import { flee366Days, isPlausibleScore } from '@psv/game-core';
import { describe, expect, it } from 'vitest';
import { createBot } from './bots';
import {
  LANE_WIDTH,
  baseSpeed,
  createCourse,
  laneX,
  type Course,
  type Pickup,
  type Row,
} from './course';
import { OBSTACLE_KINDS, type Lanes, type ObstacleKind } from './patterns';
import {
  ACTION_BUFFER_MS,
  CATCH_GAP,
  EAT_MS,
  GAP_CAP,
  JUMP_HEIGHT,
  JUMP_MS,
  MAX_BUGEO,
  MAX_HITS,
  NEAR_MISS_GAP,
  SLIDE_MS,
  START_GAP,
  catDisplayOffset,
  catRatio,
  createFlee366Rules,
  daysOf,
  jumpHeight,
  resultOf,
  slideAmount,
  wailIntervalMs,
  type Flee366Event,
  type Flee366Rules,
} from './rules';

/** 정해 둔 코스. 규칙 테스트가 우연에 기대지 않게 한다 */
function fixedCourse(
  rows: { d: number; lanes: Lanes; moving?: Row['moving'] }[],
  pickups: Pickup[] = [],
): Course {
  const built: Row[] = rows.map(({ d, lanes, moving }) => ({
    d,
    kinds: lanes,
    hit: [false, false, false],
    ...(moving && { moving }),
  }));
  return { rows: built, pickups, ensure() {} };
}
const only = (kind: ObstacleKind, d: number): { d: number; lanes: Lanes } => ({
  d,
  lanes: [null, kind, null],
});
const middle = (d: number) => only('bench', d);

function run(rules: Flee366Rules, ms: number, frameMs = 16) {
  for (let t = 0; t < ms && !rules.state.over; t += frameMs) rules.step(frameMs);
}

describe('씅질이', () => {
  it('씅질이는 처음엔 느리다가 35초쯤 뒤 주민보다 빨라진다', () => {
    expect(catRatio(0)).toBeLessThan(1);
    expect(catRatio(33)).toBeLessThan(1);
    expect(catRatio(38)).toBeGreaterThan(1);
  });

  it('울음 간격은 가까울수록 짧고 범위를 벗어나지 않는다', () => {
    expect(wailIntervalMs(CATCH_GAP)).toBeLessThan(wailIntervalMs(10));
    expect(wailIntervalMs(10)).toBeLessThan(wailIntervalMs(30));
    expect(wailIntervalMs(-5)).toBe(wailIntervalMs(CATCH_GAP));
    expect(wailIntervalMs(99)).toBe(wailIntervalMs(21));
  });

  it('화면에 그리는 씅질이 거리는 카메라 안(주민 뒤 1.2~3.4m)에 담긴다', () => {
    expect(catDisplayOffset(-3)).toBeCloseTo(1.2);
    expect(catDisplayOffset(START_GAP)).toBeGreaterThan(1.2);
    expect(catDisplayOffset(START_GAP)).toBeLessThan(catDisplayOffset(15));
    expect(catDisplayOffset(999)).toBeCloseTo(3.4);
  });
});

describe('레인 이동', () => {
  it('왼쪽·오른쪽 끝을 넘지 못한다', () => {
    const rules = createFlee366Rules(fixedCourse([]));
    for (let i = 0; i < 5; i++) rules.moveLane(-1);
    expect(rules.state.lane).toBe(0);
    run(rules, 500);
    expect(rules.state.x).toBeCloseTo(-LANE_WIDTH);
    for (let i = 0; i < 9; i++) rules.moveLane(1);
    expect(rules.state.lane).toBe(2);
    run(rules, 800);
    expect(rules.state.x).toBeCloseTo(LANE_WIDTH);
    expect(Math.abs(rules.state.x)).toBeLessThanOrEqual(LANE_WIDTH + 1e-9);
  });

  it('레인 사이를 순간이동하지 않고 0.2초 안에 한 칸 옮겨 간다', () => {
    const rules = createFlee366Rules(fixedCourse([]));
    rules.moveLane(1);
    rules.step(40);
    expect(rules.state.x).toBeGreaterThan(0);
    expect(rules.state.x).toBeLessThan(laneX(2));
    rules.step(160);
    expect(rules.state.x).toBeCloseTo(laneX(2));
  });
});

describe('장애물·감속·종료', () => {
  it('가운데 레인 장애물에 세 번 걸리면 끝난다', () => {
    const rules = createFlee366Rules(
      fixedCourse([middle(30), middle(80), middle(130), middle(180)]),
    );
    const events: string[] = [];
    for (let t = 0; t < 60_000 && !rules.state.over; t += 16) events.push(...rules.step(16));
    expect(rules.state.over).toBe('hits');
    expect(rules.state.hits).toBe(MAX_HITS);
    expect(events.filter((e) => e === 'hit')).toHaveLength(MAX_HITS);
    expect(events.at(-1)).toBe('over');
    // 네 번째는 닿지 않았다
    expect(rules.course.rows[3]?.hit[1]).toBe(false);
  });

  it('피해서 지나가면 걸리지 않는다', () => {
    const rules = createFlee366Rules(fixedCourse([middle(30), middle(80)]));
    rules.moveLane(-1);
    run(rules, 12_000);
    expect(rules.state.hits).toBe(0);
    expect(rules.state.distance).toBeGreaterThan(80);
  });

  it('같은 장애물에는 한 번만 걸린다', () => {
    const rules = createFlee366Rules(fixedCourse([middle(30)]));
    run(rules, 8000);
    expect(rules.state.hits).toBe(1);
  });

  it('한 줄에서 걸린 뒤 옆 장애물로 비켜도 그 줄에 또 걸리지 않는다', () => {
    const rules = createFlee366Rules(fixedCourse([{ d: 30, lanes: ['bench', 'bench', null] }]));
    while (rules.state.hits === 0) rules.step(8);
    rules.moveLane(-1);
    runPast(rules, 30);
    expect(rules.state.hits).toBe(1);
  });

  it('걸리면 속도가 줄고 그동안 씅질이와의 거리가 줄었다가 천천히 회복한다', () => {
    const clear = createFlee366Rules(fixedCourse([]));
    const hit = createFlee366Rules(fixedCourse([middle(20)]));
    let slowest = Infinity;
    let minGap = Infinity;
    for (let t = 0; t < 6000; t += 16) {
      clear.step(16);
      hit.step(16);
      if (hit.state.hits > 0) {
        slowest = Math.min(slowest, hit.state.speed);
        minGap = Math.min(minGap, hit.state.gap);
      }
    }
    expect(hit.state.hits).toBe(1);
    expect(slowest).toBeLessThan(clear.state.speed * 0.5);
    expect(minGap).toBeLessThan(START_GAP - 2);
    expect(hit.state.gap).toBeLessThan(clear.state.gap);
    // 다 지나면 원래 속도
    run(hit, 3000);
    expect(hit.state.speed).toBeCloseTo(baseSpeed(hit.state.elapsedMs / 1000));
  });

  it('걸림이 이어져 거리가 바닥나면 세 번 걸리기 전에 따라잡힌다', () => {
    const rules = createFlee366Rules(fixedCourse([middle(22), middle(30), middle(38)]));
    (rules.state as { gap: number }).gap = 8;
    run(rules, 20_000);
    expect(rules.state.over).toBe('caught');
    expect(rules.state.hits).toBeLessThan(MAX_HITS);
    expect(rules.state.gap).toBeLessThanOrEqual(CATCH_GAP);
  });

  it('끝난 뒤에는 시간도 거리도 더 흐르지 않는다', () => {
    const rules = createFlee366Rules(fixedCourse([middle(22), middle(30), middle(38)]));
    run(rules, 20_000);
    const before = { ...rules.state };
    expect(rules.step(500)).toEqual([]);
    rules.moveLane(1);
    rules.jump();
    rules.slide();
    expect(rules.throwBugeo()).toBe(false);
    expect(rules.state).toEqual(before);
  });

  it('프레임 길이가 달라도 같은 결과(100ms 한 번 = 16ms 여러 번)', () => {
    const a = createFlee366Rules(fixedCourse([middle(30), middle(60)]));
    const b = createFlee366Rules(fixedCourse([middle(30), middle(60)]));
    a.jump();
    b.jump();
    for (let t = 0; t < 4000; t += 100) a.step(100);
    for (let t = 0; t < 4000; t += 20) b.step(20);
    expect(a.state.distance).toBeCloseTo(b.state.distance, 6);
    expect(a.state.hits).toBe(b.state.hits);
    expect(a.state.gap).toBeCloseTo(b.state.gap, 6);
  });
});

/** 다음 줄까지 남은 시간이 ms가 될 때까지 달린다 */
function runUntil(rules: Flee366Rules, d: number, leftMs: number): void {
  while (((d - rules.state.distance) / rules.state.speed) * 1000 > leftMs) rules.step(8);
}
/** 줄 하나를 완전히 지날 때까지 달리며 일어난 일을 모은다 */
function runPast(rules: Flee366Rules, d: number): Flee366Event[] {
  const events: Flee366Event[] = [];
  while (rules.state.distance < d + 2 && !rules.state.over) events.push(...rules.step(8));
  return events;
}

describe('점프·슬라이드', () => {
  // 종류를 더하면 여기도 채워야 타입이 통과한다
  const CLEARED_BY: Record<ObstacleKind, 'jump' | 'slide' | 'none'> = {
    pot: 'jump',
    crate: 'jump',
    banner: 'slide',
    bench: 'none',
    bike: 'none',
  };

  it.each(OBSTACLE_KINDS)('%s: 맞는 동작으로만 지난다', (kind) => {
    const clearedBy = CLEARED_BY[kind];
    for (const act of ['jump', 'slide', 'none'] as const) {
      const rules = createFlee366Rules(fixedCourse([only(kind, 30)]));
      runUntil(rules, 30, 300);
      if (act !== 'none') rules[act]();
      runPast(rules, 30);
      expect(rules.state.hits, `${kind} ${act}`).toBe(act === clearedBy && act !== 'none' ? 0 : 1);
    }
  });

  it('너무 일찍 뛰어 내려오는 중이거나 너무 늦게 뛰면 걸린다', () => {
    for (const leadMs of [JUMP_MS, 60]) {
      const rules = createFlee366Rules(fixedCourse([only('crate', 30)]));
      runUntil(rules, 30, leadMs);
      rules.jump();
      runPast(rules, 30);
      expect(rules.state.hits, `${leadMs}ms 전`).toBe(1);
    }
  });

  it('동작 시간이 지나면 땅으로 돌아온다', () => {
    const rules = createFlee366Rules(fixedCourse([]));
    rules.jump();
    expect(rules.state.air).toBe('jump');
    rules.step(JUMP_MS / 2);
    expect(jumpHeight(rules.state)).toBeCloseTo(JUMP_HEIGHT);
    rules.step(JUMP_MS / 2);
    expect(rules.state.air).toBe('ground');
    expect(jumpHeight(rules.state)).toBe(0);
    rules.slide();
    rules.step(SLIDE_MS / 2);
    expect(slideAmount(rules.state)).toBe(1);
    rules.step(SLIDE_MS / 2);
    expect(rules.state.air).toBe('ground');
    expect(slideAmount(rules.state)).toBe(0);
  });

  it('동작 초반에 누른 것은 버리고, 끝나기 직전에 누른 마지막 동작은 이어서 한다', () => {
    const early = createFlee366Rules(fixedCourse([]));
    early.jump();
    early.step(JUMP_MS - ACTION_BUFFER_MS - 40);
    early.slide();
    expect(early.state.air).toBe('jump');
    early.step(ACTION_BUFFER_MS + 60);
    expect(early.state.air).toBe('ground');

    const late = createFlee366Rules(fixedCourse([]));
    late.jump();
    late.step(JUMP_MS - ACTION_BUFFER_MS + 20);
    late.jump();
    late.slide();
    expect(late.state.air).toBe('jump');
    late.step(ACTION_BUFFER_MS);
    expect(late.state.air).toBe('slide');
    late.step(SLIDE_MS);
    // 기억한 동작은 한 번만 이어진다
    expect(late.state.air).toBe('ground');
  });

  it('점프·슬라이드 중에도 레인을 옮긴다', () => {
    for (const act of ['jump', 'slide'] as const) {
      const rules = createFlee366Rules(fixedCourse([]));
      rules[act]();
      rules.step(100);
      rules.moveLane(1);
      rules.step(200);
      expect(rules.state.air).toBe(act);
      expect(rules.state.x).toBeCloseTo(laneX(2));
    }
  });
});

describe('건너오는 자전거', () => {
  const course = (startD: number, endD: number) =>
    fixedCourse([{ d: 30, lanes: [null, null, 'bike'], moving: { from: 1, to: 2, startD, endD } }]);

  it('건너온 레인에 있으면 걸리고, 떠난 레인에 있으면 지난다', () => {
    const stay = createFlee366Rules(course(10, 20));
    runPast(stay, 30);
    expect(stay.state.hits).toBe(0);
    const into = createFlee366Rules(course(10, 20));
    into.moveLane(1);
    runPast(into, 30);
    expect(into.state.hits).toBe(1);
  });

  it('아직 안 건너왔으면 보이는 자리(처음 레인)에서 걸린다', () => {
    const rules = createFlee366Rules(course(40, 50));
    runPast(rules, 30);
    expect(rules.state.hits).toBe(1);
    const away = createFlee366Rules(course(40, 50));
    away.moveLane(1);
    runPast(away, 30);
    expect(away.state.hits).toBe(0);
  });
});

describe('아슬아슬', () => {
  const nearCount = (events: readonly Flee366Event[]) =>
    events.filter((e) => e === 'nearMiss').length;

  it('닿기 직전에 비키면 한 번 알리고 씅질이와의 거리가 벌어진다', () => {
    const late = createFlee366Rules(fixedCourse([middle(30)]));
    const early = createFlee366Rules(fixedCourse([middle(30)]));
    early.moveLane(1);
    runUntil(late, 30, 250);
    late.moveLane(1);
    expect(nearCount(runPast(late, 30))).toBe(1);
    expect(nearCount(runPast(early, 30))).toBe(0);
    expect(late.state.nearMiss).toBe(1);
    expect(late.state.hits).toBe(0);
    expect(late.state.gap - early.state.gap).toBeCloseTo(NEAR_MISS_GAP, 1);
  });

  it('막히지 않은 레인에서 옮긴 것은 아슬아슬이 아니다', () => {
    const rules = createFlee366Rules(fixedCourse([{ d: 30, lanes: ['bench', null, null] }]));
    runUntil(rules, 30, 200);
    rules.moveLane(1);
    expect(nearCount(runPast(rules, 30))).toBe(0);
  });

  it('막힌 레인으로 눌렀다가 몸이 가기 전에 되돌리면 아슬아슬이 아니다', () => {
    const rules = createFlee366Rules(fixedCourse([{ d: 30, lanes: [null, null, 'bench'] }]));
    runUntil(rules, 30, 250);
    rules.moveLane(1);
    rules.moveLane(-1);
    expect(nearCount(runPast(rules, 30))).toBe(0);
    expect(rules.state.hits).toBe(0);
  });

  it('점프·슬라이드도 닿기 직전에 하면 아슬아슬, 여유 있게 하면 아니다', () => {
    const cases = [
      ['crate', 'jump'],
      ['banner', 'slide'],
    ] as const;
    for (const [kind, act] of cases) {
      for (const [leadMs, near] of [
        [220, 1],
        [400, 0],
      ] as const) {
        const rules = createFlee366Rules(fixedCourse([only(kind, 30)]));
        runUntil(rules, 30, leadMs);
        rules[act]();
        expect(nearCount(runPast(rules, 30)), `${kind} ${leadMs}ms 전`).toBe(near);
        expect(rules.state.hits).toBe(0);
      }
    }
  });

  it('걸린 줄은 아슬아슬이 아니고, 벌어진 거리는 상한을 넘지 않는다', () => {
    const hit = createFlee366Rules(fixedCourse([middle(30)]));
    runUntil(hit, 30, 90);
    hit.moveLane(1);
    expect(nearCount(runPast(hit, 30))).toBe(0);
    expect(hit.state.hits).toBe(1);

    const capped = createFlee366Rules(fixedCourse([middle(30)]));
    (capped.state as { gap: number }).gap = GAP_CAP;
    runUntil(capped, 30, 250);
    capped.moveLane(1);
    expect(nearCount(runPast(capped, 30))).toBe(1);
    expect(capped.state.gap).toBeLessThanOrEqual(GAP_CAP);
  });
});

describe('북어 줍기·던지기', () => {
  const at = (lane: number, d: number): Pickup => ({ d, lane, taken: false });

  it('같은 레인으로 지나가면 줍고, 다른 레인이면 못 줍는다', () => {
    const rules = createFlee366Rules(fixedCourse([], [at(1, 20), at(0, 40)]));
    const events: string[] = [];
    for (let t = 0; t < 8000; t += 16) events.push(...rules.step(16));
    expect(rules.state.held).toBe(1);
    expect(events).toContain('pickup');
    expect(rules.course.pickups.map((p) => p.taken)).toEqual([true, false]);
  });

  it('프레임이 길어 한 번에 건너뛰어도 줍는다', () => {
    const rules = createFlee366Rules(fixedCourse([], [at(1, 20)]));
    for (let t = 0; t < 4000; t += 100) rules.step(100);
    expect(rules.state.held).toBe(1);
  });

  it(`최대 ${MAX_BUGEO}개까지만 들고, 넘치면 길에 남는다`, () => {
    const rules = createFlee366Rules(fixedCourse([], [at(1, 20), at(1, 40), at(1, 60), at(1, 80)]));
    run(rules, 14_000);
    expect(rules.state.held).toBe(MAX_BUGEO);
    expect(rules.course.pickups.map((p) => p.taken)).toEqual([true, true, true, false]);
  });

  it('보유 0이면 던지기는 무시된다', () => {
    const rules = createFlee366Rules(fixedCourse([]));
    expect(rules.throwBugeo()).toBe(false);
    expect(rules.state.eatMs).toBe(0);
    expect(rules.state.held).toBe(0);
  });

  it('던지면 씅질이가 2초 멈춰 먹고 거리가 벌어진 뒤 다시 따라온다', () => {
    const plain = createFlee366Rules(fixedCourse([], [at(1, 12)]));
    const thrown = createFlee366Rules(fixedCourse([], [at(1, 12)]));
    run(plain, 3000);
    run(thrown, 3000);
    expect(thrown.state.held).toBe(1);
    expect(thrown.throwBugeo()).toBe(true);
    expect(thrown.state.held).toBe(0);
    expect(thrown.state.eatMs).toBe(EAT_MS);
    run(thrown, 1000);
    run(plain, 1000);
    expect(thrown.state.gap).toBeGreaterThan(plain.state.gap + 5);
    expect(thrown.state.catRun).toBe(0);
    run(thrown, 1100);
    expect(thrown.state.eatMs).toBe(0);
    run(thrown, 1000);
    expect(thrown.state.catRun).toBe(1);
    const gapNow = thrown.state.gap;
    run(thrown, 2000);
    // 다시 따라오기 시작하면 거리 증가가 멈추거나 줄어드는 속도로 돌아온다
    expect(thrown.state.gap - gapNow).toBeLessThan(2);
  });

  it('먹는 중에 또 던져도 북어를 낭비하지 않는다', () => {
    const rules = createFlee366Rules(fixedCourse([], [at(1, 12), at(1, 40)]));
    run(rules, 6000);
    expect(rules.state.held).toBe(2);
    expect(rules.throwBugeo()).toBe(true);
    expect(rules.throwBugeo()).toBe(false);
    expect(rules.state.held).toBe(1);
  });
});

describe('점수·시간·367일', () => {
  it('경과 61초면 366일', () => {
    expect(resultOf({ elapsedMs: 61_000 })).toEqual({ score: 366, durationMs: 61_000 });
    const rules = createFlee366Rules(createCourse(3));
    const bot = createBot(rules);
    while (rules.state.elapsedMs < 61_000 && !rules.state.over) {
      bot();
      rules.step(16);
    }
    expect(rules.state.over).toBeNull();
    expect(rules.state.elapsedMs).toBeGreaterThanOrEqual(61_000);
    expect(daysOf(rules.state)).toBeGreaterThanOrEqual(366);
  });

  it('result는 언제나 score === flee366Days(durationMs)이고 서버 검사를 통과한다', () => {
    for (const ms of [0, 1, 999, 12_345.678, 61_000, 61_170, 200_000.4]) {
      const r = resultOf({ elapsedMs: ms });
      expect(Number.isInteger(r.durationMs)).toBe(true);
      expect(r.score).toBe(flee366Days(r.durationMs));
      expect(isPlausibleScore('flee366', r.score, r.durationMs)).toBe(true);
    }
  });

  it('367일을 넘기는 순간 한 번만 알린다', () => {
    const rules = createFlee366Rules(fixedCourse([]));
    let miracles = 0;
    let atMs = 0;
    for (let t = 0; t < 70_000; t += 16) {
      const events = rules.step(16);
      if (events.includes('miracle')) {
        miracles++;
        atMs = rules.state.elapsedMs;
      }
      if (t < 60_000) expect(rules.state.miracle).toBe(false);
    }
    expect(miracles).toBe(1);
    expect(flee366Days(Math.floor(atMs))).toBeGreaterThanOrEqual(367);
    expect(flee366Days(Math.floor(atMs) - 20)).toBeLessThan(367);
  });
});
