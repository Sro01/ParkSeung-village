import {
  CLONE_STILL,
  cloneTicks,
  createCloneMotion,
  createRng,
  stepCloneMotion,
  type CloneMotion,
} from '@psv/game-core';
import { CLONE_MAPS, CLONE_TUNING, type CloneCatView, type CloneInput } from '@psv/shared';
import { describe, expect, it } from 'vitest';
import { createClonePredictor, createTickClock } from './predict';

const { tickMs, move, punch } = CLONE_TUNING;
const map = CLONE_MAPS.clonePlaza;
const FRAME = 1000 / 60;
const FULL_STEP = (move.walkSpeed * FRAME) / 1000;
/** 석상에서 떨어진 트인 바닥 */
const START = { x: 14, z: 12, ry: 0 };

interface Net {
  /** 한쪽으로 가는 데 걸리는 시간 */
  delay: number;
  /** 0~이만큼 더 늦는다 */
  jitter?: number;
  /** 이 간격마다 stallMs 동안 막혔다가 한꺼번에 온다(유실 뒤 다시 보내기) */
  stallEvery?: number;
  stallMs?: number;
  /** 서버 틱이 이 비율만큼 길다 */
  slow?: number;
}
interface Play {
  net: Net;
  ms: number;
  /** 지금 누르고 있는 것(act는 그 순간의 한 프레임에만) */
  hold(ms: number): CloneInput;
  /** 서버가 그 틱을 계산하기 전에 끼어든다 */
  rule?(m: CloneMotion, tick: number): void;
  firstTick?: number;
  /** 이 동안 화면이 멈춘다(가려진 탭) */
  hidden?: [number, number];
  staleAck?: { seq: number; tick: number };
}
interface Frame {
  ms: number;
  x: number;
  z: number;
  ry: number;
  action: string;
}

/** 서버·통신·화면을 가짜 시계로 함께 돌리고 화면에 나온 것을 모은다 */
function play({ net, ms: until, hold, rule, firstTick = 0, hidden, staleAck }: Play) {
  const rng = createRng('net');
  const arrive = { up: 0, down: 0 };
  const travel = (now: number, way: 'up' | 'down') => {
    let at = now + net.delay + rng() * (net.jitter ?? 0);
    if (net.stallEvery && net.stallMs) {
      const into = at % net.stallEvery;
      if (into < net.stallMs) at += net.stallMs - into;
    }
    // TCP라 순서는 바뀌지 않는다
    return (arrive[way] = Math.max(arrive[way], at));
  };
  const up: { at: number; seq: number; input: CloneInput }[] = [];
  const down: { at: number; cat: CloneCatView; tick: number; ack: typeof ack }[] = [];

  const real = createCloneMotion(START, START.ry);
  let ack: { seq: number; tick: number } | null = staleAck ?? null;
  let held = CLONE_STILL;
  let tick = firstTick - 1;
  let serverAt = 20;
  const view = (): CloneCatView => ({
    id: 'me',
    x: Math.floor(real.x * 512) / 512,
    z: Math.floor(real.z * 512) / 512,
    ry: real.ry,
    action: real.action,
  });

  const clock = createTickClock();
  const predictor = createClonePredictor(map, view());
  let seq = 0;
  let sent = '';
  let sentAt = 0;
  let act: CloneInput['act'] = null;
  const frames: Frame[] = [];
  const pose = { x: 0, z: 0, ry: 0 };

  for (let now = 0; now < until; now += FRAME) {
    while (serverAt <= now) {
      tick++;
      let seen: number | null = null;
      while (up[0] && up[0].at <= serverAt) {
        const got = up.shift()!;
        held = { ...got.input, act: got.input.act ?? held.act };
        seen = got.seq;
      }
      rule?.(real, tick);
      if (tick >= 0) stepCloneMotion(map, real, held);
      held = { ...held, act: null };
      if (seen !== null) ack = { seq: seen, tick };
      down.push({ at: travel(serverAt, 'down'), cat: view(), tick, ack });
      serverAt += tickMs * (1 + (net.slow ?? 0));
    }
    const input = hold(now);
    act = input.act ?? act;
    if (hidden && now >= hidden[0] && now < hidden[1]) continue;
    let news: (typeof down)[number] | undefined;
    while (down[0] && down[0].at <= now) {
      news = down.shift()!;
      clock.heard(news.tick, news.at);
    }
    if (news) predictor.correct({ ...news, eaten: 0, over: false }, clock.alpha);
    for (let n = clock.advance(now); n > 0; n--) {
      const next = { ...input, act };
      act = null;
      const key = `${next.x},${next.z},${next.run}`;
      const again = (next.x !== 0 || next.z !== 0) && now - sentAt >= move.inputRepeatMs;
      if (next.act || key !== sent || again) {
        sent = key;
        sentAt = now;
        up.push({ at: travel(now, 'up'), seq, input: next });
        predictor.sent(seq++);
      }
      predictor.step(next);
    }
    predictor.pose(clock.alpha, FRAME, pose);
    frames.push({ ms: now, ...pose, action: predictor.motion.action });
  }
  return { frames, real, predictor };
}

const toward = (angle: number, act: CloneInput['act'] = null): CloneInput => ({
  x: Math.sin(angle),
  z: Math.cos(angle),
  run: false,
  act,
});
const between = (frames: readonly Frame[], from: number, to: number) =>
  frames.filter((f) => f.ms >= from && f.ms < to);
/** 프레임마다 옮긴 거리(한 프레임 걸음에 대한 비율) */
const paces = (frames: readonly Frame[]) =>
  frames.slice(1).map((f, i) => Math.hypot(f.x - frames[i]!.x, f.z - frames[i]!.z) / FULL_STEP);
/** 가던 쪽으로 옮긴 거리. 음수면 뒤로 튄 것이다 */
const along = (frames: readonly Frame[], angle: number) =>
  frames
    .slice(1)
    .map(
      (f, i) =>
        ((f.x - frames[i]!.x) * Math.sin(angle) + (f.z - frames[i]!.z) * Math.cos(angle)) /
        FULL_STEP,
    );
const EAST = Math.PI / 2;

const NETS: [string, Net][] = [
  ['지연 없음', { delay: 1 }],
  ['지연 100ms', { delay: 50, jitter: 8 }],
  ['지연 200ms', { delay: 100, jitter: 15 }],
];

describe('내 씅질이 예측', () => {
  it.each(NETS)('%s: 곧장 걷는 동안 걸음이 고르고, 멈추면 서버와 같은 자리다', (_, net) => {
    const { frames, real } = play({
      net,
      ms: 6000,
      hold: (ms) => (ms > 300 && ms < 4000 ? toward(EAST) : CLONE_STILL),
    });
    const walking = paces(between(frames, 1500, 3900));
    expect(Math.min(...walking)).toBeGreaterThan(0.85);
    expect(Math.max(...walking)).toBeLessThan(1.15);
    // 누른 지 한 틱 남짓이면 움직인다
    expect(between(frames, 0, 300 + tickMs * 2).at(-1)!.x).toBeGreaterThan(START.x);
    const end = frames.at(-1)!;
    expect(Math.hypot(end.x - real.x, end.z - real.z)).toBeLessThan(0.01);
  });

  it.each(NETS)('%s: 이리저리 꺾어도 뒤로 튀거나 앞으로 뛰지 않는다', (_, net) => {
    const { frames } = play({
      net,
      ms: 9000,
      hold: (ms) => (ms > 300 ? toward(EAST + Math.sin(ms / 500) * 1.2) : CLONE_STILL),
    });
    const walking = paces(between(frames, 1500, 9000));
    expect(Math.min(...walking)).toBeGreaterThan(0.6);
    expect(Math.max(...walking)).toBeLessThan(1.45);
  });

  it('패킷이 200ms씩 묶여 와도 걷는 동안 뒤로 가지 않고 서버로 모인다', () => {
    const { frames, real } = play({
      net: { delay: 60, jitter: 20, stallEvery: 1300, stallMs: 200 },
      ms: 9000,
      hold: (ms) => (ms > 300 && ms < 6500 ? toward(EAST) : CLONE_STILL),
    });
    expect(Math.min(...along(between(frames, 500, 6400), EAST))).toBeGreaterThan(0);
    const end = frames.at(-1)!;
    expect(Math.hypot(end.x - real.x, end.z - real.z)).toBeLessThan(0.01);
  });

  it('같은 입력을 되풀이해 보내도 시작을 세는 동안의 ack부터 어긋나지 않는다', () => {
    const { frames, real } = play({
      net: { delay: 50, jitter: 30 },
      ms: 9000,
      firstTick: -40,
      hold: (ms) => (ms < 7500 ? toward(EAST) : CLONE_STILL),
    });
    const walking = paces(between(frames, 40 * tickMs + 600, 7400));
    expect(walking.length).toBeGreaterThan(200);
    expect(Math.min(...walking)).toBeGreaterThan(0.85);
    expect(Math.max(...walking)).toBeLessThan(1.15);
    const end = frames.at(-1)!;
    expect(Math.hypot(end.x - real.x, end.z - real.z)).toBeLessThan(0.01);
  });

  it('서버 시계가 1.5% 느려도 오래 걸은 뒤 멈출 때 되돌아오지 않는다', () => {
    const { frames } = play({
      net: { delay: 40, slow: 0.015 },
      ms: 13_000,
      hold: (ms) => (ms > 300 && ms < 11_000 ? toward(EAST) : CLONE_STILL),
    });
    const stopped = between(frames, 11_100, 13_000);
    expect(Math.abs(stopped.at(-1)!.x - stopped[0]!.x)).toBeLessThan(0.2);
  });

  it('시작을 세는 동안 밀고 있으면 0에 걷기 시작하고 제자리에서 떨지 않는다', () => {
    const { frames } = play({
      net: { delay: 50, jitter: 8 },
      ms: 4000,
      firstTick: -20,
      hold: () => toward(EAST),
    });
    const go = 20 + 20 * tickMs;
    for (const f of between(frames, 0, go - 250)) expect(f.x).toBeCloseTo(START.x, 2);
    expect(Math.min(...along(frames, EAST))).toBeGreaterThan(-0.05);
    expect(frames.at(-1)!.x).toBeGreaterThan(START.x + 3);
  });

  it('냥펀치는 한 번만 휘두르고, 스턴이 오면 서버 자리로 부드럽게 돌아가 풀릴 때까지 선다', () => {
    let hitAt: number | null = null;
    const { frames, real, predictor } = play({
      net: { delay: 100, jitter: 15 },
      ms: 3800,
      hold: (ms) => toward(EAST, ms >= 1000 && ms < 1000 + FRAME ? 'punch' : null),
      rule(m, tick) {
        if (m.action !== 'punch' || hitAt !== null) return;
        hitAt = tick;
        m.willStun = true;
      },
    });
    const actions = frames.map((f) => f.action).filter((a, i, all) => a !== all[i - 1]);
    expect(actions.filter((a) => a === 'punch')).toHaveLength(1);
    expect(actions.filter((a) => a === 'stun')).toHaveLength(1);
    const stunned = frames.filter((f) => f.action === 'stun');
    expect(stunned.at(-1)!.ms - stunned[0]!.ms).toBeCloseTo(punch.stunMs, -2.5);
    // 되돌아갈 때도 한 프레임에 훌쩍 뛰지 않는다
    expect(Math.max(...paces(frames))).toBeLessThan(4);
    expect(real.action).toBe('walk');
    // 굳어 있는 동안에도 다시 휘두를 때까지의 시간은 간다
    expect(predictor.punchWait).toBe(0);
    expect(Math.abs(frames.at(-1)!.x - real.x)).toBeLessThan(0.7);
  });

  it('서버가 받지 않은 냥펀치는 거두고, 곧 다시 휘두를 수 있다', () => {
    const { frames, predictor } = play({
      net: { delay: 30 },
      ms: 1500,
      hold: (ms) => ({ ...CLONE_STILL, act: ms >= 500 && ms < 500 + FRAME ? 'punch' : null }),
      rule: (m) => (m.punchWait = 5),
    });
    expect(frames.some((f) => f.action === 'punch')).toBe(true);
    expect(frames.at(-1)!.action).toBe('idle');
    expect(predictor.punchWait).toBe(0);
  });

  it('그루밍은 지연이 흔들려도 켜진 채 깜빡이지 않는다', () => {
    const { frames } = play({
      net: { delay: 60, jitter: 60 },
      ms: 3000,
      hold: (ms) => ({ ...CLONE_STILL, act: ms >= 500 && ms < 500 + FRAME ? 'groom' : null }),
    });
    expect(frames.map((f) => f.action).filter((a, i, all) => a !== all[i - 1])).toEqual([
      'idle',
      'groom',
    ]);
  });

  it('스턴 도중에 들어오면 풀릴 때까지 밀어도 서 있다', () => {
    const left = cloneTicks(1000);
    const { frames } = play({
      net: { delay: 50 },
      ms: 3000,
      firstTick: 500,
      hold: () => toward(EAST),
      rule(m, tick) {
        if (tick !== 500) return;
        m.action = 'stun';
        m.left = left;
      },
    });
    for (const f of between(frames, 300, 900)) expect(f.x).toBeCloseTo(START.x, 1);
    expect(frames.at(-1)!.x).toBeGreaterThan(START.x + 2);
  });

  it('새로고침하기 전의 ack는 무시하고, 가려졌다 돌아와도 이어 걷는다', () => {
    const { frames, real } = play({
      net: { delay: 50, jitter: 8 },
      ms: 9000,
      firstTick: 900,
      staleAck: { seq: 4000, tick: 800 },
      hidden: [2000, 5000],
      hold: (ms) =>
        (ms > 300 && ms < 1900) || (ms > 5500 && ms < 7500) ? toward(EAST) : CLONE_STILL,
    });
    const walking = along(between(frames, 1000, 1850), EAST);
    expect(Math.min(...walking)).toBeGreaterThan(0.8);
    expect(Math.min(...along(between(frames, 5500, 7500), EAST))).toBeGreaterThan(-0.05);
    expect(Math.abs(frames.at(-1)!.x - real.x)).toBeLessThan(0.01);
  });

  it('서버의 답이 끊기면 1초쯤만 앞서 가고 선다', () => {
    const cat: CloneCatView = { id: 'me', ...START, action: 'idle' };
    const predictor = createClonePredictor(map, cat);
    predictor.correct({ cat, tick: 5, ack: null, eaten: 0, over: false }, 0);
    predictor.sent(0);
    for (let i = 0; i < 100; i++) predictor.step(toward(EAST));
    expect(predictor.motion.x - START.x).toBeLessThan(2);
  });
});
