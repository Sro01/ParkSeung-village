import { flee366Days, isPlausibleScore } from '@psv/game-core';
import { Group, Scene } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createActionStream } from '@/input/actions';
import { useMinigameHud } from '@/store/hud';
import { createFakeEngine, fakeGltf } from '../fakeEngine';
import { createFlee366 } from './index';
import {
  CATCH_GAP,
  EAT_MS,
  FIRST_ROW_D,
  LANE_WIDTH,
  MAX_BUGEO,
  MAX_HITS,
  MIN_ROW_SPACING,
  START_GAP,
  baseSpeed,
  catDisplayOffset,
  catRatio,
  createCourse,
  createFlee366Rules,
  daysOf,
  laneX,
  resultOf,
  rowSpacing,
  wailIntervalMs,
  type Course,
  type Flee366Rules,
  type ObstacleKind,
  type Pickup,
  type Row,
} from './rules';

vi.mock('@/render/assets', () => ({
  loadGltf: vi.fn(() =>
    Promise.resolve(fakeGltf(['idle', 'wailFollow', 'run', 'meow', 'eat', 'rub'])),
  ),
  unloadGltf: vi.fn(() => Promise.resolve()),
}));
const residents = vi.hoisted(() => ({ roots: [] as Group[] }));
vi.mock('@/render/sandbox/avatars', () => ({
  createResidentView: vi.fn(() => {
    const root = new Group();
    residents.roots.push(root);
    return Promise.resolve({
      root,
      setLocomotion() {},
      play() {},
      update() {},
      dispose() {},
    });
  }),
}));
const audio = vi.hoisted(() => ({ meow: vi.fn(), purr: vi.fn(), setListener: vi.fn() }));
vi.mock('@/audio/audio', () => audio);

type Lanes = [ObstacleKind | null, ObstacleKind | null, ObstacleKind | null];

/** 정해 둔 코스. 규칙 테스트가 우연에 기대지 않게 한다 */
function fixedCourse(rows: { d: number; lanes: Lanes }[], pickups: Pickup[] = []): Course {
  const built: Row[] = rows.map((r) => ({ d: r.d, kinds: r.lanes, hit: [false, false, false] }));
  return { rows: built, pickups, ensure() {} };
}
const crate: ObstacleKind = 'crate';
const middle = (d: number): { d: number; lanes: Lanes } => ({ d, lanes: [null, crate, null] });

function run(rules: Flee366Rules, ms: number, frameMs = 16) {
  for (let t = 0; t < ms && !rules.state.over; t += frameMs) rules.step(frameMs);
}

/** 다음 줄의 빈 레인으로 옮겨 가는 봇. 한 번에 한 칸만 움직인다 */
function stepBot(rules: Flee366Rules, opts: { grab?: boolean; throwBelow?: number } = {}) {
  const { state, course } = rules;
  const next = course.rows.find((r) => r.d + 1.2 > state.distance);
  if (next) {
    const free = [0, 1, 2].filter((l) => next.kinds[l] === null);
    const pickup = opts.grab
      ? course.pickups.find((p) => !p.taken && p.d + 0.6 > state.distance && p.d < next.d)
      : undefined;
    const want =
      pickup && free.includes(pickup.lane)
        ? pickup.lane
        : free.includes(state.lane)
          ? state.lane
          : free.reduce((a, b) => (Math.abs(b - state.lane) < Math.abs(a - state.lane) ? b : a));
    if (want < state.lane) rules.moveLane(-1);
    else if (want > state.lane) rules.moveLane(1);
  }
  if (opts.throwBelow !== undefined && state.gap < opts.throwBelow) rules.throwBugeo();
}

function runBot(seed: number, maxMs: number, opts: Parameters<typeof stepBot>[1] = {}) {
  const rules = createFlee366Rules(createCourse(seed));
  for (let t = 0; t < maxMs && !rules.state.over; t += 16) {
    stepBot(rules, opts);
    rules.step(16);
  }
  return rules;
}

describe('난이도 곡선', () => {
  it('속도는 시간에 따라 늘다가 한계에서 멈춘다', () => {
    expect(baseSpeed(0)).toBeLessThan(baseSpeed(30));
    expect(baseSpeed(30)).toBeLessThan(baseSpeed(60));
    expect(baseSpeed(1000)).toBe(baseSpeed(500));
  });

  it('씅질이는 처음엔 느리다가 1분쯤 뒤 주민보다 빨라진다', () => {
    expect(catRatio(0)).toBeLessThan(1);
    expect(catRatio(120)).toBeGreaterThan(1);
  });

  it('장애물 줄 간격은 줄어들되 피할 시간이 남는 하한이 있다', () => {
    expect(rowSpacing(0)).toBeGreaterThan(rowSpacing(300));
    expect(rowSpacing(1e6)).toBe(MIN_ROW_SPACING);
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

describe('코스 생성', () => {
  it('같은 시드는 같은 코스, 다른 시드는 다른 코스', () => {
    const a = createCourse('abc');
    const b = createCourse('abc');
    const c = createCourse('abd');
    for (const course of [a, b, c]) course.ensure(2000);
    expect(a.rows.map((r) => [r.d, r.kinds])).toEqual(b.rows.map((r) => [r.d, r.kinds]));
    expect(a.pickups.map((p) => [p.d, p.lane])).toEqual(b.pickups.map((p) => [p.d, p.lane]));
    expect(c.rows.map((r) => r.kinds)).not.toEqual(a.rows.map((r) => r.kinds));
  });

  it('나눠서 만들어도 한 번에 만든 것과 같다', () => {
    const split = createCourse(7);
    for (let d = 100; d <= 2000; d += 137) split.ensure(d);
    const whole = createCourse(7);
    whole.ensure(2000);
    const n = Math.min(split.rows.length, whole.rows.length);
    expect(n).toBeGreaterThan(50);
    expect(split.rows.slice(0, n).map((r) => [r.d, r.kinds])).toEqual(
      whole.rows.slice(0, n).map((r) => [r.d, r.kinds]),
    );
  });

  it('시드 400개 × 4000m: 세 레인이 한꺼번에 막히는 줄이 없고 한 칸 이동으로 늘 이어진다', () => {
    for (let seed = 0; seed < 400; seed++) {
      const course = createCourse(seed);
      course.ensure(4000);
      expect(course.rows[0]?.d).toBeGreaterThanOrEqual(FIRST_ROW_D);
      course.rows.forEach((row, i) => {
        const blocked = row.kinds.map((k) => k !== null);
        const free = [0, 1, 2].filter((l) => !blocked[l]);
        expect(free.length, `seed ${seed} row ${i}`).toBeGreaterThanOrEqual(1);
        expect(blocked.filter(Boolean).length, `seed ${seed} row ${i}`).toBeGreaterThanOrEqual(1);
        const prev = course.rows[i - 1];
        if (!prev) return;
        expect(row.d - prev.d).toBeGreaterThanOrEqual(MIN_ROW_SPACING);
        for (const a of [0, 1, 2].filter((l) => prev.kinds[l] === null)) {
          expect(
            [a - 1, a, a + 1].some((b) => b >= 0 && b <= 2 && !blocked[b]),
            `seed ${seed} row ${i} from lane ${a}`,
          ).toBe(true);
        }
      });
    }
  });

  it('북어는 앞뒤 줄이 모두 빈 레인에, 두 줄 사이에 놓이고 드물게 나온다', () => {
    let pickups = 0;
    for (let seed = 0; seed < 100; seed++) {
      const course = createCourse(seed);
      course.ensure(3000);
      for (const p of course.pickups) {
        pickups++;
        const after = course.rows.findIndex((r) => r.d > p.d);
        const before = course.rows[after - 1];
        const next = course.rows[after];
        expect(before?.kinds[p.lane]).toBeNull();
        expect(next?.kinds[p.lane]).toBeNull();
      }
    }
    // 3000m(약 5분)에 평균 한 자릿수~십여 개
    expect(pickups / 100).toBeGreaterThan(3);
    expect(pickups / 100).toBeLessThan(30);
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
    expect(rules.throwBugeo()).toBe(false);
    expect(rules.state).toEqual(before);
  });

  it('프레임 길이가 달라도 같은 결과(100ms 한 번 = 16ms 여러 번)', () => {
    const a = createFlee366Rules(fixedCourse([middle(30), middle(60)]));
    const b = createFlee366Rules(fixedCourse([middle(30), middle(60)]));
    for (let t = 0; t < 4000; t += 100) a.step(100);
    for (let t = 0; t < 4000; t += 20) b.step(20);
    expect(a.state.distance).toBeCloseTo(b.state.distance, 6);
    expect(a.state.hits).toBe(b.state.hits);
    expect(a.state.gap).toBeCloseTo(b.state.gap, 6);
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
    const rules = runBot(3, 61_000);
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

describe('난이도(봇 시뮬레이션)', () => {
  it('아무 입력 없이 두면 시드 200개 모두 끝나고, 너무 오래 버티지 않는다', () => {
    const times: number[] = [];
    for (let seed = 0; seed < 200; seed++) {
      const rules = createFlee366Rules(createCourse(seed));
      run(rules, 600_000);
      expect(rules.state.over, `seed ${seed}`).not.toBeNull();
      times.push(rules.state.elapsedMs / 1000);
    }
    times.sort((a, b) => a - b);
    const median = times[100] ?? 0;
    const longest = times.at(-1) ?? 0;
    console.log(
      `무입력 생존(초): 최단 ${times[0]?.toFixed(1)} 중앙 ${median.toFixed(1)} 최장 ${longest.toFixed(1)}`,
    );
    expect(median).toBeGreaterThan(8);
    expect(median).toBeLessThan(40);
  });

  it('완벽히 피하는 봇은 시드 100개 모두 61초(366일)를 넘기고 367일째의 기적을 본다', () => {
    const times: number[] = [];
    for (let seed = 0; seed < 100; seed++) {
      const rules = runBot(seed, 600_000);
      expect(rules.state.elapsedMs, `seed ${seed}`).toBeGreaterThan(61_200);
      expect(rules.state.hits).toBe(0);
      expect(rules.state.miracle).toBe(true);
      times.push(rules.state.elapsedMs / 1000);
    }
    times.sort((a, b) => a - b);
    console.log(
      `완벽 봇 생존(초): 최단 ${times[0]?.toFixed(1)} 중앙 ${times[50]?.toFixed(1)} 최장 ${times.at(-1)?.toFixed(1)}`,
    );
  });

  it('완벽 봇도 북어를 줍고 던지며 달리면 끝까지 걸리지 않고 언젠가는 따라잡힌다', () => {
    const times: number[] = [];
    for (let seed = 0; seed < 100; seed++) {
      const rules = runBot(seed, 900_000, { grab: true, throwBelow: 9 });
      expect(rules.state.over, `seed ${seed}`).toBe('caught');
      expect(rules.state.hits).toBe(0);
      times.push(rules.state.elapsedMs / 1000);
    }
    times.sort((a, b) => a - b);
    console.log(
      `북어 쓰는 봇(초): 최단 ${times[0]?.toFixed(1)} 중앙 ${times[50]?.toFixed(1)} 최장 ${times.at(-1)?.toFixed(1)}`,
    );
  });
});

describe('미니게임 조립(가짜 엔진)', () => {
  async function setup(seed = 5) {
    const engine = createFakeEngine();
    engine.setView(new Scene(), engine.camera);
    vi.spyOn(engine.canvas, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 844,
      bottom: 390,
      width: 844,
      height: 390,
      x: 0,
      y: 0,
      toJSON() {},
    });
    const game = createFlee366(seed);
    await game.load(engine);
    const input = createActionStream(document.body);
    game.start(input, 0);
    const tick = (ms: number) => {
      for (let t = 0; t < ms; t += 16) game.update(16);
    };
    const cleanup = () => {
      game.dispose();
      input.dispose();
      engine.dispose();
    };
    return { engine, game, input, tick, cleanup };
  }
  const press = (code: string) => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
  };

  it('카운트다운 3초 동안은 시간이 흐르지 않고, 끝나면 달리기 시작한다', async () => {
    const { game, tick, cleanup } = await setup();
    expect(useMinigameHud.getState().countdown).toBe(3);
    tick(2800);
    expect(game.state.elapsedMs).toBe(0);
    expect(game.state.distance).toBe(0);
    tick(400);
    expect(game.state.elapsedMs).toBeGreaterThan(0);
    expect(game.result().durationMs).toBeLessThan(1000);
    cleanup();
  });

  it('A/D·방향키와 화면 왼쪽·오른쪽 절반 탭으로 한 레인씩 옮긴다', async () => {
    const { engine, game, tick, cleanup } = await setup();
    tick(3300);
    press('KeyA');
    expect(game.state.lane).toBe(0);
    press('ArrowLeft');
    expect(game.state.lane).toBe(0);
    press('KeyD');
    press('ArrowRight');
    expect(game.state.lane).toBe(2);
    engine.canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: 100, bubbles: true }));
    expect(game.state.lane).toBe(1);
    engine.canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: 700, bubbles: true }));
    expect(game.state.lane).toBe(2);
    // 키를 누르고 있는 반복 입력은 무시
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA', repeat: true }));
    expect(game.state.lane).toBe(2);
    expect(engine.canvas.hasAttribute('data-ui')).toBe(true);
    cleanup();
    expect(engine.canvas.hasAttribute('data-ui')).toBe(false);
  });

  it('E/Space 던지기: 북어가 없으면 아무 일 없고, 있으면 씅질이가 먹는다', async () => {
    const { game, input, tick, cleanup } = await setup();
    tick(3300);
    input.trigger('act');
    expect(game.state.eatMs).toBe(0);
    expect(useMinigameHud.getState().caption).toBe('북어가 없어요');
    (game.state as { held: number }).held = 2;
    input.trigger('act');
    expect(game.state.held).toBe(1);
    expect(game.state.eatMs).toBeGreaterThan(0);
    cleanup();
  });

  it('입력 없이 두면 붙잡혀 끝나고, 결과는 서버 검사를 통과한다', async () => {
    const { game, tick, cleanup } = await setup();
    let frames = 0;
    while (!game.finished && frames++ < 60 * 200) game.update(16);
    expect(game.finished).toBe(true);
    expect(game.state.over).not.toBeNull();
    const { score, durationMs } = game.result();
    expect(score).toBe(flee366Days(durationMs));
    expect(score).toBe(game.days);
    expect(isPlausibleScore('flee366', score, durationMs)).toBe(true);
    expect(useMinigameHud.getState().caption).toContain('이장님께 붙잡혔다');
    expect(audio.meow).toHaveBeenCalledWith('wail', expect.any(Object));
    tick(100);
    cleanup();
  });

  it('세 번째로 걸려 깜빡이던 중에 끝나도 붙잡힌 주민은 보인다', async () => {
    let checked = 0;
    for (let seed = 0; seed < 12 && checked === 0; seed++) {
      const { game, cleanup } = await setup(seed);
      let frames = 0;
      while (game.state.over === null && frames++ < 60 * 200) game.update(16);
      if (game.state.over === 'hits') {
        checked++;
        // 붙잡힌 장면이 흐르는 동안 한 프레임도 사라지지 않는다
        for (let t = 0; t < 700; t += 16) {
          game.update(16);
          expect(residents.roots.at(-1)?.visible).toBe(true);
        }
      }
      cleanup();
    }
    expect(checked).toBe(1);
  });

  it('dispose 뒤에는 키 입력이 규칙에 닿지 않고, 두 번 불러도 안전하다', async () => {
    const { game, tick, cleanup } = await setup();
    tick(3300);
    cleanup();
    press('KeyA');
    expect(game.state.lane).toBe(1);
    expect(() => game.dispose()).not.toThrow();
  });
});
