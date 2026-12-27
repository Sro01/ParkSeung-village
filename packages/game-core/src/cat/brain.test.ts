import { describe, expect, test } from 'vitest';
import {
  EXCLUSIVE_COOLDOWN_MS,
  EXCLUSIVE_MAX_MS,
  FURNITURE,
  INTERACTIONS,
  MAPS,
  isWalkable,
} from '@psv/shared';
import type { FurnitureRot, MapDef, PlacedFurniture, Vec2 } from '@psv/shared';
import { dailyCatPlan } from '../catDay';
import type { CatDayPlan } from '../catDay';
import { guestSpotByKey, guestSpots } from '../guestSpots';
import { createHomeMaps, sanitizeLayout } from '../home';
import { findPath } from '../pathfinding';
import { createRng } from '../rng';
import { homeSeats, mapSeats, seatByKey } from '../seats';
import type { SeatSpot } from '../seats';
import { dayKey } from '../time';
import { CAT_STATE_NAMES, CAT_TUNING, CatBrain } from './brain';
import type { CatEvent, CatPlayerView, ExclusiveKind, GuestHome } from './brain';

const map = MAPS.parkseung;
const DAY_MS = 86_400_000;
const T0 = Date.UTC(2026, 11, 16, 3);

function findDay(pred: (p: CatDayPlan) => boolean, m: MapDef = map, skip = 0): string {
  let seen = 0;
  for (let i = 0; i < 5000; i++) {
    const k = dayKey(Date.UTC(2026, 0, 1) + i * DAY_MS);
    if (pred(dailyCatPlan(k, m)) && seen++ >= skip) return k;
  }
  throw new Error('조건에 맞는 날이 없음');
}

const streetDay = findDay((p) => p.homeSpot === 'streetMid');
const grumpyStreetDay = findDay((p) => p.homeSpot === 'streetMid' && p.mood === 'grumpy');
const goodStreetDay = findDay((p) => p.homeSpot === 'streetMid' && p.mood === 'good');
const normalStreetDay = findDay((p) => p.homeSpot === 'streetMid' && p.mood === 'normal');

const always = (): number => 0;
const never = (): number => 0.99;

function pv(id: string, pos: Vec2, extra: Partial<CatPlayerView> = {}): CatPlayerView {
  return { id, pos: { x: pos.x, z: pos.z }, level: 1, exposed: [], ...extra };
}

function beside(brain: CatBrain, d = 1.5): Vec2 {
  const { x, z } = brain.pos;
  const around = [
    { x: x + d, z },
    { x: x - d, z },
    { x, z: z + d },
    { x, z: z - d },
  ];
  const free = around.find((p) => isWalkable(map, p));
  if (!free) throw new Error('씅질이 곁에 설 곳이 없다');
  return free;
}

const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.z - b.z);

class Sim {
  now = T0;
  readonly log: { at: number; e: CatEvent }[] = [];
  constructor(
    readonly brain: CatBrain,
    public players: () => CatPlayerView[],
  ) {}

  step(ms = 100): CatEvent[] {
    this.now += ms;
    const ev = this.brain.tick(ms, this.now, this.players());
    for (const e of ev) this.log.push({ at: this.now, e });
    return ev;
  }

  runFor(ms: number): CatEvent[] {
    const out: CatEvent[] = [];
    const end = this.now + ms;
    while (this.now < end) out.push(...this.step());
    return out;
  }

  runUntil(pred: (e: CatEvent) => boolean, maxMs: number): CatEvent | null {
    const end = this.now + maxMs;
    while (this.now < end) {
      const hit = this.step().find(pred);
      if (hit) return hit;
    }
    return null;
  }
}

function demandSim(day = streetDay, rand: () => number = always): Sim {
  const brain = new CatBrain(map, day, rand);
  const a = beside(brain, 2);
  return new Sim(brain, () => [pv('a', a)]);
}

function toDemand(sim: Sim): void {
  const ev = sim.runUntil((e) => e.type === 'demand', 10_000);
  expect(ev).toEqual({ type: 'demand', playerId: 'a' });
  expect(sim.brain.state).toBe('demand');
  expect(sim.brain.targetId).toBe('a');
}

function toChase(sim: Sim): number {
  toDemand(sim);
  const at = sim.now;
  sim.brain.ignoreDemand('a', at);
  expect(sim.step()).toContainEqual({ type: 'chaseStart', playerId: 'a' });
  expect(sim.brain.state).toBe('chase');
  return at;
}

const FREE_STATES = ['idle', 'wander', 'goHome', 'nap', 'groom', 'loaf', 'lickNose', 'bellyUp'];

describe('CatBrain 기본', () => {
  test('처음엔 오늘의 자리에서 시작하고 사람이 없어도 돈다', () => {
    const brain = new CatBrain(map, streetDay, createRng(1));
    expect(brain.homeSpot).toBe('streetMid');
    expect(brain.pos).toEqual(map.catSpots.streetMid);
    expect(brain.mood).toBe(dailyCatPlan(streetDay, map).mood);
    const sim = new Sim(brain, () => []);
    expect(() => sim.runFor(120_000)).not.toThrow();
    expect(isWalkable(map, brain.pos)).toBe(true);
    expect(FREE_STATES).toContain(brain.state);
    expect(brain.targetId).toBeNull();
  });

  test('쉬는 동안엔 집 자리나 산책 간 다른 씅질이 자리 근처에 있다', () => {
    const brain = new CatBrain(map, streetDay, createRng('home'));
    const sim = new Sim(brain, () => []);
    const spots = Object.values(map.catSpots);
    const nearSpot = (p: Vec2) => Math.min(...spots.map((s) => dist(p, s)));
    let rested = 0;
    for (let i = 0; i < 6000; i++) {
      sim.step();
      if (brain.state === 'wander' || brain.state === 'goHome') continue;
      rested++;
      expect(nearSpot(brain.pos)).toBeLessThan(CAT_TUNING.homeRadius + 1);
    }
    expect(rested).toBeGreaterThan(1000);
  });
});

describe('산책·덜 가만히 있기', () => {
  /** 사람 없이 ms 동안 돌리며 틱마다 위치·상태를 모은다 */
  function timeline(m: MapDef, day: string, seed: string | number, ms: number) {
    const sim = new Sim(new CatBrain(m, day, createRng(seed)), () => []);
    const out: { pos: Vec2; state: string }[] = [];
    const end = sim.now + ms;
    while (sim.now < end) {
      sim.step();
      out.push({ pos: sim.brain.pos, state: sim.brain.state });
    }
    return out;
  }

  /** 집에서 homeRadius보다 먼 다른 자리 중 1.5m 안까지 가 본 곳 */
  function visitedFarSpots(m: MapDef, day: string, seed: string | number): string[] {
    const plan = dailyCatPlan(day, m);
    const home = m.catSpots[plan.homeSpot] ?? m.spawn;
    const t = timeline(m, day, seed, 600_000);
    return Object.entries(m.catSpots)
      .filter(([k, s]) => k !== plan.homeSpot && dist(s, home) > CAT_TUNING.homeRadius)
      .filter(([, s]) => t.some((x) => dist(x.pos, s) <= 1.5))
      .map(([k]) => k);
  }

  /** 시드 5개로 10분씩 돌린 걷는 시간(wander·goHome) 비율의 평균 */
  const movingShare = (day: string): number => {
    let sum = 0;
    for (let seed = 1; seed <= 5; seed++) {
      const t = timeline(map, day, seed, 600_000);
      sum += t.filter((x) => x.state === 'wander' || x.state === 'goHome').length / t.length;
    }
    return sum / 5;
  };

  test('(a) 기분 좋은 날 10분이면 집에서 먼 다른 자리로 한 번 이상 산책 간다', () => {
    expect(visitedFarSpots(map, goodStreetDay, 1).length).toBeGreaterThan(0);
  });

  test('(b) 걷는 시간 비율(시드 5개 평균): 기분 좋은 날 40% 이상, 보통 날 35% 이상', () => {
    expect(movingShare(goodStreetDay)).toBeGreaterThanOrEqual(0.4);
    expect(movingShare(normalStreetDay)).toBeGreaterThanOrEqual(0.35);
  });

  test('(c) 기분 나쁜 날은 30% 이하만 걷는다(시드 5개 평균)', () => {
    expect(movingShare(grumpyStreetDay)).toBeLessThanOrEqual(0.3);
  });

  test.each([
    ['101동', MAPS.dong101],
    ['크리스마스 마을', MAPS.xmas],
  ])('(d) %s에서도 다른 자리로 산책 간다', (_, m) => {
    expect(
      visitedFarSpots(
        m,
        findDay((p) => p.mood === 'good', m),
        1,
      ).length,
    ).toBeGreaterThan(0);
  });

  test.each([
    ['parkseung', MAPS.parkseung],
    ['dong101', MAPS.dong101],
  ])('냄새 맡기: 근처 소품 옆까지 걸어가 그쪽을 보고 잠깐 선다 (%s)', (_, m) => {
    // 어떤 종류를 맡는지는 brain이 정한다: 여기서는 무슨 소품이든 그 곁에서 그쪽을 보는지만 본다
    const props = m.props.map((p) => p.at);
    const sim = new Sim(
      new CatBrain(
        m,
        findDay((p) => p.mood === 'normal', m),
        createRng(1),
      ),
      () => [],
    );
    let sniffs = 0;
    let prev = sim.brain.state as string;
    for (let i = 0; i < 6000; i++) {
      sim.step();
      const { pos, facing, state } = sim.brain;
      if (prev === 'wander' && state === 'idle') {
        const facingProp = props.some((p) => {
          if (dist(pos, p) > 2) return false;
          const want = Math.atan2(p.x - pos.x, p.z - pos.z);
          return Math.abs(Math.atan2(Math.sin(want - facing), Math.cos(want - facing))) < 0.05;
        });
        if (facingProp) sniffs++;
      }
      prev = state;
    }
    expect(sniffs).toBeGreaterThan(0);
  });

  /** 집에서 homeRadius+1보다 멀리 걸어 나갈 때까지(=산책 중) 돌린다 */
  function toPatrol(sim: Sim, home: Vec2): void {
    const end = sim.now + 600_000;
    while (sim.now < end) {
      sim.step();
      if (sim.brain.state === 'wander' && dist(sim.brain.pos, home) > CAT_TUNING.homeRadius + 1) {
        return;
      }
    }
    throw new Error('산책을 나가지 않음');
  }

  /** 끼어든 활동이 끝난 뒤 다음으로 걷는 상태가 goHome이고 집에 닿는다 */
  function expectGoesHome(sim: Sim, home: Vec2): void {
    sim.players = () => [];
    const end = sim.now + 30_000;
    while (sim.now < end && sim.brain.state !== 'wander' && sim.brain.state !== 'goHome') {
      sim.step();
    }
    expect(sim.brain.state).toBe('goHome');
    const back = sim.now + 120_000;
    while (sim.now < back && dist(sim.brain.pos, home) > 0.5) sim.step();
    expect(dist(sim.brain.pos, home)).toBeLessThanOrEqual(0.5);
  }

  test('(e) 산책 중 마중이 끼어들면 그쪽이 먼저이고, 끝나면 산책을 버리고 집으로', () => {
    const home = map.catSpots.streetMid ?? { x: 0, z: 0 };
    const sim = new Sim(new CatBrain(map, goodStreetDay, createRng(1)), () => []);
    toPatrol(sim, home);
    const a = beside(sim.brain, 3);
    sim.players = () => [pv('a', a, { level: 7 })];
    sim.brain.greet('a', sim.now);
    sim.step();
    expect(sim.brain.state).toBe('approach');
    expect(sim.runUntil((e) => e.type === 'meow', 10_000)).toEqual({ type: 'meow' });
    expectGoesHome(sim, home);
  });

  test('(e) 산책 중 곁의 주민에게 요구가 끼어들면 요구가 먼저이고, 끝나면 집으로', () => {
    const home = map.catSpots.streetMid ?? { x: 0, z: 0 };
    const sim = new Sim(new CatBrain(map, normalStreetDay, createRng(3)), () => []);
    toPatrol(sim, home);
    // 걸어가는 씅질이 곁에 붙어 다닌다
    sim.players = () => [pv('a', beside(sim.brain, 1))];
    expect(sim.runUntil((e) => e.type === 'demand', 180_000)).toEqual({
      type: 'demand',
      playerId: 'a',
    });
    expect(sim.brain.state).toBe('demand');
    // 산책 길이나 산책 간 자리에서 요구했다
    expect(dist(sim.brain.pos, home)).toBeGreaterThan(CAT_TUNING.homeRadius);
    sim.brain.receiveBugeo('a', sim.now);
    expect(sim.brain.state).toBe('eat');
    expectGoesHome(sim, home);
  });

  test('(e) 산책 중에도 독점 요청을 바로 받는다', () => {
    const home = map.catSpots.streetMid ?? { x: 0, z: 0 };
    const sim = new Sim(new CatBrain(map, goodStreetDay, createRng(3)), () => []);
    toPatrol(sim, home);
    sim.players = () => [pv('a', beside(sim.brain, 1), { level: 5 })];
    expect(sim.brain.requestExclusive('a', 'hold', sim.now)).toBe(true);
    expect(sim.step()).toContainEqual({
      type: 'exclusiveStart',
      playerId: 'a',
      interaction: 'hold',
    });
    expect(sim.brain.state).toBe('held');
  });
});

describe('요구', () => {
  test('가까이 온 주민에게 가끔 demand → 무시하면 chaseStart', () => {
    const sim = demandSim();
    toDemand(sim);
    sim.brain.ignoreDemand('a', sim.now);
    expect(sim.brain.state).toBe('chase');
    expect(sim.step()).toEqual([{ type: 'chaseStart', playerId: 'a' }]);
  });

  test('요구를 다른 주민이 무시했다고 해도 대상이 아니면 그대로', () => {
    const sim = demandSim();
    toDemand(sim);
    sim.brain.ignoreDemand('b', sim.now);
    expect(sim.step()).toEqual([]);
    expect(sim.brain.state).toBe('demand');
  });

  test('요구 시간 초과 → chaseStart', () => {
    const sim = demandSim();
    toDemand(sim);
    const at = sim.now;
    const ev = sim.runUntil((e) => e.type === 'chaseStart', 20_000);
    expect(ev).toEqual({ type: 'chaseStart', playerId: 'a' });
    expect(sim.now - at).toBe(CAT_TUNING.demandTimeoutMs);
  });

  test('요구 중 북어 → eat, 추격 없음', () => {
    const sim = demandSim();
    toDemand(sim);
    expect(sim.brain.receiveBugeo('a', sim.now)).toEqual([]);
    expect(sim.brain.state).toBe('eat');
    const ev = sim.runFor(30_000);
    expect(ev.filter((e) => e.type === 'chaseStart')).toEqual([]);
    expect(sim.brain.state).not.toBe('chase');
  });

  test('같은 주민에게는 쿨다운 동안 다시 요구하지 않는다', () => {
    const sim = demandSim();
    toDemand(sim);
    sim.brain.receiveBugeo('a', sim.now);
    const resolvedAt = sim.now;
    let a = beside(sim.brain, 2);
    sim.players = () => {
      if (dist(a, sim.brain.pos) > 3) a = beside(sim.brain, 2);
      return [pv('a', a)];
    };
    expect(
      sim.runFor(CAT_TUNING.demandCooldownMs - 1_000).filter((e) => e.type === 'demand'),
    ).toEqual([]);
    const again = sim.runUntil((e) => e.type === 'demand', 20_000);
    expect(again).toEqual({ type: 'demand', playerId: 'a' });
    expect(sim.now - resolvedAt).toBeGreaterThanOrEqual(CAT_TUNING.demandCooldownMs);
  });

  test('요구 중에 다른 주민이 북어를 주면 요구가 풀린다', () => {
    const sim = demandSim();
    toDemand(sim);
    sim.brain.receiveBugeo('b', sim.now);
    expect(sim.brain.state).toBe('eat');
    expect(sim.runFor(20_000).filter((e) => e.type === 'chaseStart')).toEqual([]);
  });

  test('요구 대상이 나가면 추격 없이 평소로', () => {
    const sim = demandSim();
    toDemand(sim);
    expect(sim.brain.playerLeft('a', sim.now)).toEqual([]);
    sim.players = () => [];
    expect(sim.runFor(20_000)).toEqual([]);
    expect(FREE_STATES).toContain(sim.brain.state);
  });

  test('5단계(다리에 비비기 다음 단계)부터 곁에 있으면 먼저 와서 비비고, 따라다니지 않고 간다', () => {
    const at = (brain: CatBrain) => ({ x: brain.pos.x + 6, z: brain.pos.z });
    const visits = (level: number) => {
      const brain = new CatBrain(map, streetDay, always);
      const spot = at(brain);
      const sim = new Sim(brain, () => [pv('a', spot, { level })]);
      sim.step();
      return { brain, sim, spot };
    };
    const { brain, sim, spot } = visits(CAT_TUNING.rubVisitMinLevel);
    expect(CAT_TUNING.rubVisitMinLevel).toBe(5);
    expect(brain.targetId).toBe('a');
    for (let t = 0; t < 100 && brain.state !== 'rub'; t++) sim.step();
    expect(brain.state).toBe('rub');
    expect(dist(brain.pos, spot)).toBeLessThan(1.5);
    while (brain.state === 'rub') sim.step();
    expect(brain.targetId).toBeNull();

    // 4단계는 요구만 할 수 있고 비비러 오지는 않는다
    const four = visits(4);
    const far = new Set<string>();
    for (let t = 0; t < 100; t++) {
      four.sim.step();
      far.add(four.brain.state);
    }
    expect(far.has('rub')).toBe(false);
  });

  test('먼저 와서 비비는 건 확률이라 안 올 수도 있다', () => {
    const brain = new CatBrain(map, streetDay, never);
    const spot = { x: brain.pos.x + 6, z: brain.pos.z };
    const sim = new Sim(brain, () => [pv('a', spot, { level: 7 })]);
    sim.runFor(5_000);
    expect(brain.targetId).toBeNull();
  });
});

describe('추격', () => {
  test('본인이 북어 + 3초 안 10탭 → released', () => {
    const sim = demandSim();
    toChase(sim);
    expect(sim.brain.receiveBugeo('a', sim.now)).toEqual([]);
    expect(sim.brain.state).toBe('eat');
    sim.runFor(1_000);
    expect(sim.brain.patResult('a', 10, 3_000, sim.now)).toEqual([
      { type: 'chaseEnd', playerId: 'a', reason: 'released' },
    ]);
    expect(sim.brain.state).toBe('reactPat');
  });

  test('북어 없이 팡팡만 → 계속, 북어 뒤 9탭도 계속', () => {
    const sim = demandSim();
    toChase(sim);
    expect(sim.brain.patResult('a', 12, 2_000, sim.now)).toEqual([]);
    expect(sim.brain.state).toBe('chase');
    sim.brain.receiveBugeo('a', sim.now);
    expect(sim.brain.patResult('a', 9, 3_000, sim.now)).toEqual([]);
    sim.runFor(2_000);
    expect(sim.brain.state).toBe('chase');
    expect(sim.brain.patResult('a', 10, 2_900, sim.now)).toEqual([
      { type: 'chaseEnd', playerId: 'a', reason: 'released' },
    ]);
  });

  test('다른 주민이 북어를 주면 즉시 released (367일째의 구원)', () => {
    const sim = demandSim();
    toChase(sim);
    expect(sim.brain.receiveBugeo('b', sim.now)).toEqual([
      { type: 'chaseEnd', playerId: 'a', reason: 'released' },
    ]);
    expect(sim.brain.state).toBe('eat');
    expect(sim.brain.targetId).toBeNull();
  });

  test('60초 지나면 gaveUp', () => {
    const sim = demandSim();
    const start = toChase(sim);
    const ev = sim.runUntil((e) => e.type === 'chaseEnd', 70_000);
    expect(ev).toEqual({ type: 'chaseEnd', playerId: 'a', reason: 'gaveUp' });
    expect(sim.now - start).toBe(60_000);
  });

  test('대상이 방을 나가면 chaseEnd(left)', () => {
    const sim = demandSim();
    toChase(sim);
    expect(sim.brain.playerLeft('a', sim.now)).toEqual([
      { type: 'chaseEnd', playerId: 'a', reason: 'left' },
    ]);
    sim.players = () => [];
    expect(sim.step()).toEqual([]);
  });

  test('대상이 players에서 빠지기만 해도 chaseEnd(left)', () => {
    const sim = demandSim();
    toChase(sim);
    sim.players = () => [pv('b', { x: 30.5, z: 20.5 })];
    expect(sim.step()).toEqual([{ type: 'chaseEnd', playerId: 'a', reason: 'left' }]);
  });

  test('추격 중에는 독점 요청을 버린다', () => {
    const sim = demandSim();
    toChase(sim);
    sim.brain.requestExclusive('b', 'walk', sim.now);
    sim.players = () => [pv('a', beside(sim.brain, 2)), pv('b', beside(sim.brain, -2))];
    expect(sim.runFor(1_000).filter((e) => e.type === 'exclusiveStart')).toEqual([]);
    expect(sim.brain.state).toBe('chase');
  });

  test('추격은 대상을 따라다니고, 멀어지면 우다다로 따라잡는다', () => {
    const sim = demandSim();
    const brain = sim.brain;
    toChase(sim);
    const start = { x: brain.pos.x + 1.5, z: 21.5 };
    const t0 = sim.now;
    // 감속 전 속도로 달아나 거리를 벌려 본다
    const playerAt = (): Vec2 => ({ x: start.x + (4 * (sim.now - t0)) / 1000, z: start.z });
    sim.players = () => [pv('a', playerAt())];
    let maxGap = 0;
    let maxSpeed = 0;
    for (let i = 0; i < 100; i++) {
      sim.step();
      maxGap = Math.max(maxGap, dist(brain.pos, playerAt()));
      maxSpeed = Math.max(maxSpeed, brain.speed);
    }
    expect(brain.state).toBe('chase');
    expect(maxGap).toBeLessThan(CAT_TUNING.catchUpDist + 1);
    expect(maxSpeed).toBeCloseTo(CAT_TUNING.runSpeed);
    expect(dist(brain.pos, playerAt())).toBeLessThan(CAT_TUNING.catchUpDist + 1);
  });

  test('추격이 끝난 뒤 평소 상태로 돌아오고 독점도 받는다', () => {
    const sim = demandSim();
    toChase(sim);
    sim.brain.receiveBugeo('b', sim.now);
    sim.runFor(5_000);
    expect(FREE_STATES.concat(['approach', 'demand'])).toContain(sim.brain.state);
    expect(sim.brain.state).not.toBe('chase');
    sim.brain.requestExclusive('a', 'hold', sim.now);
    expect(sim.runUntil((e) => e.type === 'exclusiveStart', 5_000)).toEqual({
      type: 'exclusiveStart',
      playerId: 'a',
      interaction: 'hold',
    });
  });
});

describe('독점', () => {
  function exclusiveSim(rand: () => number = never): Sim {
    const brain = new CatBrain(map, streetDay, rand);
    const a = { x: brain.pos.x + 1.2, z: brain.pos.z };
    const b = { x: brain.pos.x - 1.2, z: brain.pos.z };
    return new Sim(brain, () => [pv('a', a, { level: 4 }), pv('b', b, { level: 5 })]);
  }

  function start(sim: Sim, id = 'a', kind: 'walk' | 'hold' = 'walk'): number {
    sim.brain.requestExclusive(id, kind, sim.now);
    expect(sim.step()).toContainEqual({ type: 'exclusiveStart', playerId: id, interaction: kind });
    return sim.now;
  }

  test('같은 틱에 두 명이 산책 요청 → 한 명만 exclusiveStart', () => {
    for (const seed of ['x', 'y', 'z', 'w']) {
      const sim = exclusiveSim(createRng(seed));
      sim.step();
      sim.brain.requestExclusive('a', 'walk', sim.now);
      sim.brain.requestExclusive('b', 'walk', sim.now);
      expect(sim.brain.state).not.toBe('follow');
      const starts = sim.step().filter((e) => e.type === 'exclusiveStart');
      expect(starts).toHaveLength(1);
      expect(sim.brain.state).toBe('follow');
      expect(sim.brain.targetId).toBe(starts[0]?.type === 'exclusiveStart' && starts[0].playerId);
    }
  });

  test('독점은 150초 정확히 timeout', () => {
    const sim = exclusiveSim();
    const s = start(sim);
    const ev = sim.runUntil((e) => e.type === 'exclusiveEnd', EXCLUSIVE_MAX_MS + 1_000);
    expect(ev).toEqual({ type: 'exclusiveEnd', playerId: 'a', reason: 'timeout' });
    expect(sim.now - s).toBe(EXCLUSIVE_MAX_MS);
  });

  test('쿨다운 중 요청 거부, 쿨다운 뒤 수락(접수 여부를 돌려준다)', () => {
    const sim = exclusiveSim();
    start(sim);
    expect(sim.brain.requestExclusive('b', 'hold', sim.now)).toBe(false);
    expect(sim.brain.endExclusive('a', sim.now)).toEqual([
      { type: 'exclusiveEnd', playerId: 'a', reason: 'ended' },
    ]);
    const ended = sim.now;
    sim.runFor(EXCLUSIVE_COOLDOWN_MS - 100);
    expect(sim.brain.requestExclusive('b', 'hold', sim.now)).toBe(false);
    expect(sim.step().filter((e) => e.type === 'exclusiveStart')).toEqual([]);
    expect(sim.now - ended).toBe(EXCLUSIVE_COOLDOWN_MS);
    expect(sim.brain.requestExclusive('b', 'hold', sim.now)).toBe(true);
    // 쉬는 사이 걸어갔으면 b에게 온 뒤에 시작한다
    expect(sim.runUntil((e) => e.type === 'exclusiveStart', 5_000)).toEqual({
      type: 'exclusiveStart',
      playerId: 'b',
      interaction: 'hold',
    });
  });

  test('독점 중 다른 주민의 요청·종료는 무시', () => {
    const sim = exclusiveSim();
    start(sim, 'a', 'walk');
    sim.brain.requestExclusive('b', 'hold', sim.now);
    expect(sim.step().filter((e) => e.type === 'exclusiveStart')).toEqual([]);
    expect(sim.brain.endExclusive('b', sim.now)).toEqual([]);
    expect(sim.brain.targetId).toBe('a');
    expect(sim.brain.state).toBe('follow');
  });

  test('독점 중 대상이 나가면 즉시 exclusiveEnd(left), 쿨다운 후 다른 요청 수락', () => {
    const sim = exclusiveSim();
    start(sim, 'a', 'hold');
    expect(sim.brain.playerLeft('a', sim.now)).toEqual([
      { type: 'exclusiveEnd', playerId: 'a', reason: 'left' },
    ]);
    expect(sim.brain.state).not.toBe('held');
    expect(sim.brain.targetId).toBeNull();
    expect(isWalkable(map, sim.brain.pos)).toBe(true);
    const b = { x: sim.brain.pos.x - 1.2, z: sim.brain.pos.z };
    sim.players = () => [pv('b', b)];
    sim.runFor(EXCLUSIVE_COOLDOWN_MS);
    sim.brain.requestExclusive('b', 'walk', sim.now);
    expect(sim.step()).toContainEqual({
      type: 'exclusiveStart',
      playerId: 'b',
      interaction: 'walk',
    });
  });

  test('독점 중 대상이 players에서 빠지기만 해도(playerLeft 미호출) 풀린다', () => {
    const sim = exclusiveSim();
    start(sim, 'a', 'hold');
    const b = { x: sim.brain.pos.x - 1.2, z: sim.brain.pos.z };
    sim.players = () => [pv('b', b)];
    expect(sim.step()).toEqual([{ type: 'exclusiveEnd', playerId: 'a', reason: 'left' }]);
    expect(sim.brain.targetId).toBeNull();
    expect(isWalkable(map, sim.brain.pos)).toBe(true);
  });

  test('hold 중 pos는 대상 위치를 따른다', () => {
    const sim = exclusiveSim();
    let a = { x: sim.brain.pos.x + 1.2, z: sim.brain.pos.z };
    sim.players = () => [pv('a', a)];
    start(sim, 'a', 'hold');
    expect(sim.brain.state).toBe('held');
    expect(sim.brain.pos).toEqual(a);
    a = { x: a.x + 7.3, z: a.z - 1.1 };
    sim.step();
    expect(sim.brain.pos).toEqual(a);
  });

  test('walk 중엔 대상 옆을 따라 걷는다', () => {
    const brain = new CatBrain(map, streetDay, never);
    const start0 = { x: brain.pos.x + 1.5, z: 21.5 };
    const sim = new Sim(brain, () => [pv('a', start0)]);
    brain.requestExclusive('a', 'walk', sim.now);
    sim.step();
    const t0 = sim.now;
    const playerAt = (): Vec2 => ({ x: start0.x + (4 * (sim.now - t0)) / 1000, z: start0.z });
    sim.players = () => [pv('a', playerAt())];
    let maxGap = 0;
    for (let i = 0; i < 80; i++) {
      sim.step();
      maxGap = Math.max(maxGap, dist(brain.pos, playerAt()));
    }
    expect(brain.state).toBe('follow');
    expect(maxGap).toBeLessThan(CAT_TUNING.catchUpDist + 1);
  });

  test('독점이 시작되면 진행 중이던 요구는 추격 없이 취소된다', () => {
    const sim = demandSim();
    toDemand(sim);
    sim.brain.requestExclusive('a', 'walk', sim.now);
    expect(sim.step()).toContainEqual({
      type: 'exclusiveStart',
      playerId: 'a',
      interaction: 'walk',
    });
    expect(sim.runFor(20_000).filter((e) => e.type === 'chaseStart')).toEqual([]);
  });
});

describe('부르기', () => {
  const far = (brain: CatBrain): Vec2 => {
    const spot = Object.values(map.catSpots).find((s) => dist(s, brain.pos) > 12);
    if (!spot) throw new Error('먼 자리가 없음');
    return spot;
  };

  test('부른 주민에게 달려와 멈춰 선 뒤에 도착이 되고, 걷는 동안에는 따라다닌다', () => {
    const brain = new CatBrain(map, streetDay, never);
    let at = far(brain);
    const sim = new Sim(brain, () => [pv('a', at)]);
    sim.step();
    expect(brain.call('a', sim.now)).toBe(true);
    expect(brain.call('a', sim.now)).toBe(true);
    for (let i = 0; i < 150 && !brain.arrived; i++) sim.step();
    expect(brain.arrived).toBe(true);
    expect(brain.beside(at)).toBe(true);
    // 다시 움직이면 도착이 풀린다
    at = { x: at.x + 0.2, z: at.z };
    sim.step();
    expect(brain.arrived).toBe(false);
    expect(brain.caller).toBe('a');
  });

  test('다른 주민에게 가는 중이거나 매여 있으면 거절하고, 거두거나 떠나면 풀린다', () => {
    const brain = new CatBrain(map, streetDay, never);
    const at = far(brain);
    let ids = ['a', 'b'];
    const sim = new Sim(brain, () => ids.map((id) => pv(id, at)));
    sim.step();
    brain.call('a', sim.now);
    expect(brain.call('b', sim.now)).toBe(false);
    expect(brain.requestExclusive('b', 'walk', sim.now)).toBe(false);
    brain.cancelRequest('a', sim.now);
    expect(brain.caller).toBeNull();
    expect(brain.call('b', sim.now)).toBe(true);
    ids = ['a'];
    sim.step();
    expect(brain.caller).toBeNull();
    expect(brain.call('b', sim.now)).toBe(false);
  });

  test('요구하던 중에 부르면 추격 없이 부른 사람에게 간다', () => {
    const sim = demandSim();
    toDemand(sim);
    expect(sim.brain.call('a', sim.now)).toBe(true);
    sim.runFor(CAT_TUNING.demandTimeoutMs + 1000);
    expect(sim.log.some(({ e }) => e.type === 'chaseStart')).toBe(false);
  });
});

describe('만지기·반응·마중', () => {
  test('반팔 + grumpy 날 만지면 bite 이벤트에 노출 부위 포함', () => {
    const brain = new CatBrain(map, grumpyStreetDay, always);
    expect(brain.mood).toBe('grumpy');
    const exposed = ['leftArm', 'rightArm'] as const;
    const sim = new Sim(brain, () => [pv('a', beside(brain), { exposed: [...exposed] })]);
    sim.step();
    const ev = brain.touch('a', sim.now);
    expect(ev).toHaveLength(1);
    const bite = ev[0];
    expect(bite?.type).toBe('bite');
    if (bite?.type === 'bite') {
      expect(bite.playerId).toBe('a');
      expect(exposed).toContain(bite.part);
    }
    expect(brain.state).toBe('bite');
  });

  test('긴팔이면 grumpy여도 물지 않고 가끔 하악질만', () => {
    const brain = new CatBrain(map, grumpyStreetDay, always);
    const sim = new Sim(brain, () => [pv('a', beside(brain))]);
    sim.step();
    expect(brain.touch('a', sim.now)).toEqual([{ type: 'hiss', playerId: 'a' }]);
    expect(brain.state).toBe('hiss');
  });

  test('기분 좋은 날 긴팔로 만지면 이벤트 없이 반응만', () => {
    const brain = new CatBrain(map, goodStreetDay, always);
    const sim = new Sim(brain, () => [pv('a', beside(brain))]);
    sim.step();
    expect(brain.touch('a', sim.now)).toEqual([]);
    expect(brain.state).toBe('reactPet');
    sim.runFor(3_000);
    expect(brain.state).not.toBe('reactPet');
  });

  test('react: 상호작용마다 반응 상태', () => {
    const brain = new CatBrain(map, goodStreetDay, never);
    const a = beside(brain);
    const sim = new Sim(brain, () => [pv('a', a)]);
    sim.step();
    expect(brain.react('scratchCrown', 'a', sim.now)).toEqual({ events: [], accepted: true });
    expect(brain.state).toBe('purr');
    sim.runFor(5_000);
    brain.react('rubLegs', 'a', sim.now);
    expect(brain.state).toBe('rub');
    sim.runFor(3_000);
    brain.react('giveChuru', 'a', sim.now);
    expect(brain.state).toBe('eat');
  });

  test('팡팡 결과는 북어를 드리거나 팡팡이 받아들여진 직후에만 reactPat, 한 번 쓰면 닫힌다', () => {
    const brain = new CatBrain(map, goodStreetDay, never);
    const sim = new Sim(brain, () => [pv('a', beside(brain)), pv('b', beside(brain, -1.5))]);
    sim.step();
    const before = brain.state;
    expect(brain.patResult('a', 10, 3_000, sim.now)).toEqual([]);
    expect(brain.state).toBe(before);

    brain.receiveBugeo('a', sim.now);
    sim.runFor(2_000);
    // 북어를 드린 사람만 받는다
    brain.patResult('b', 10, 3_000, sim.now);
    expect(brain.state).not.toBe('reactPat');
    brain.patResult('a', 10, 3_000, sim.now);
    expect(brain.state).toBe('reactPat');
    sim.runFor(3_000);
    brain.patResult('a', 10, 3_000, sim.now);
    expect(brain.state).not.toBe('reactPat');

    expect(brain.react('pat', 'b', sim.now)).toEqual({ events: [], accepted: true });
    sim.runFor(CAT_TUNING.patWindowMs + 100);
    brain.patResult('b', 10, 3_000, sim.now);
    expect(brain.state).not.toBe('reactPat');
  });

  test('react: 바쁘면 accepted false, 물리면 bite 이벤트와 accepted false', () => {
    const sim = demandSim();
    toChase(sim);
    expect(sim.brain.react('petHead', 'b', sim.now)).toEqual({ events: [], accepted: false });
    expect(sim.brain.react('giveBugeo', 'b', sim.now)).toEqual({
      events: [{ type: 'chaseEnd', playerId: 'a', reason: 'released' }],
      accepted: true,
    });

    const brain = new CatBrain(map, grumpyStreetDay, always);
    const s2 = new Sim(brain, () => [pv('a', beside(brain), { exposed: ['leftArm'] })]);
    s2.step();
    const r = brain.react('pat', 'a', s2.now);
    expect(r.accepted).toBe(false);
    expect(r.events).toEqual([{ type: 'bite', playerId: 'a', part: 'leftArm' }]);
    // 물렸으면 팡팡 창도 열리지 않는다
    s2.runFor(1_000);
    brain.patResult('a', 10, 3_000, s2.now);
    expect(brain.state).not.toBe('reactPat');
  });

  describe('무릎에 앉히기·같이 낮잠', () => {
    function seated(kind: 'lapSit' | 'napTogether', maxMs?: number) {
      const brain = new CatBrain(map, goodStreetDay, never, maxMs);
      const at = { ...beside(brain) };
      const sim = new Sim(brain, () => [pv('a', at, { level: 6 }), pv('b', beside(brain, 1))]);
      sim.step();
      expect(brain.react(kind, 'a', sim.now).accepted).toBe(true);
      return { brain, at, sim };
    }

    test.each([
      ['lapSit', 'lapSit'],
      ['napTogether', 'bellyNap'],
    ] as const)('%s: 움직이지 않으면 계속 그 자리에 있는다', (kind, state) => {
      const { brain, at, sim } = seated(kind);
      sim.runFor(10 * 60_000);
      expect(brain.state).toBe(state);
      expect(brain.targetId).toBe('a');
      expect(brain.pos).toEqual(at);
    });

    test('주민이 움직이면 바로 일어나고 따라 끌려가지 않는다', () => {
      const { brain, at, sim } = seated('lapSit');
      sim.runFor(5_000);
      const seat = { ...at };
      at.x += 0.4;
      sim.step();
      expect(brain.state).not.toBe('lapSit');
      expect(brain.targetId).toBeNull();
      expect(dist(brain.pos, seat)).toBeLessThan(0.05);
    });

    test('앉기 직전에 보낸 이동이 늦게 와도 일어나지 않고 자리만 맞춘다', () => {
      const { brain, at, sim } = seated('lapSit');
      at.x += 0.3;
      sim.runFor(5_000);
      expect(brain.state).toBe('lapSit');
      expect(brain.pos).toEqual(at);
    });

    test('주민이 나가면 일어난다', () => {
      const { brain, sim } = seated('napTogether');
      brain.playerLeft('a', sim.now);
      expect(brain.state).not.toBe('bellyNap');
    });

    test('앉아 있는 동안 만지기·북어·독점은 받지 않고, 앉힌 주민만 자세를 바꾼다', () => {
      const { brain, sim } = seated('lapSit');
      for (const kind of ['petHead', 'giveBugeo', 'giveChuru', 'hold', 'napTogether'] as const)
        expect(brain.react(kind, 'b', sim.now).accepted).toBe(false);
      expect(brain.state).toBe('lapSit');
      expect(brain.react('napTogether', 'a', sim.now).accepted).toBe(true);
      expect(brain.state).toBe('bellyNap');
    });

    describe('최대 시간이 있을 때', () => {
      const MAX = 180_000;

      test('그 시각에 일어나 평소로 돌아가고, 다른 주민의 상호작용을 받는다', () => {
        const { brain, sim } = seated('lapSit', MAX);
        sim.runFor(MAX - 100);
        expect(brain.state).toBe('lapSit');
        sim.step();
        expect(FREE_STATES).toContain(brain.state);
        expect(brain.targetId).toBeNull();
        expect(isWalkable(map, brain.pos)).toBe(true);
        expect(brain.react('petHead', 'b', sim.now).accepted).toBe(true);
      });

      test('무릎과 낮잠을 바꿔도 처음 앉힌 때부터 이어서 센다', () => {
        const { brain, sim } = seated('lapSit', MAX);
        sim.runFor(100_000);
        expect(brain.react('napTogether', 'a', sim.now).accepted).toBe(true);
        sim.runFor(60_000);
        expect(brain.react('lapSit', 'a', sim.now).accepted).toBe(true);
        sim.runFor(MAX - 160_000 - 100);
        expect(brain.state).toBe('lapSit');
        sim.step();
        expect(FREE_STATES).toContain(brain.state);
      });

      test('끝난 뒤 같은 주민이 다시 청하면 새로 센다', () => {
        const { brain, sim } = seated('napTogether', MAX);
        sim.runFor(MAX);
        expect(FREE_STATES).toContain(brain.state);
        expect(brain.react('napTogether', 'a', sim.now).accepted).toBe(true);
        sim.runFor(MAX - 100);
        expect(brain.state).toBe('bellyNap');
        sim.step();
        expect(FREE_STATES).toContain(brain.state);
      });

      test('끝난 뒤 앉아 있던 주민이 움직이거나 나가도 씅질이는 하던 대로다', () => {
        const { brain, at, sim } = seated('lapSit', MAX);
        sim.runFor(MAX);
        const before = brain.state;
        at.x += 0.4;
        sim.step();
        expect(brain.state).toBe(before);
        expect(brain.playerLeft('a', sim.now)).toEqual([]);
        expect(brain.state).toBe(before);
        expect(brain.targetId).toBeNull();
      });

      test.each(['parkseung', 'dong101'] as const)(
        '%s: 주민이 가만히 있어도 5초 안에 곁에서 걸어 나간다',
        (mapId) => {
          const m = MAPS[mapId];
          let checked = 0;
          const stuck: number[] = [];
          for (let seed = 0; seed < 100; seed++) {
            const day = dayKey(T0 + seed * DAY_MS);
            const brain = new CatBrain(m, day, createRng(`seat:${seed}`), 1_000);
            let players: CatPlayerView[] = [];
            const sim = new Sim(brain, () => players);
            // 혼자 돌아다니게 두어 앉는 자리를 흩뜨린다
            sim.runFor(seed * 500);
            const at = brain.pos;
            players = [pv('a', at, { level: 6 })];
            sim.step();
            expect(brain.react(seed % 2 ? 'lapSit' : 'napTogether', 'a', sim.now).accepted).toBe(
              true,
            );
            sim.runFor(900);
            expect(brain.targetId).toBe('a');
            let far = false;
            let demanded = false;
            for (let t = 0; t < 5_000 && !far && !demanded; t += 100) {
              sim.step();
              demanded = brain.targetId === 'a';
              far = dist(brain.pos, at) >= 0.8;
            }
            // 북어 요구가 끼어들면 곁에 머무는 것이 맞다
            if (demanded) continue;
            checked++;
            if (!far) stuck.push(seed);
          }
          expect(stuck).toEqual([]);
          expect(checked).toBeGreaterThan(50);
        },
      );
    });
  });

  test('비비는 중에 상대가 피하면 허공에 비비지 않고 멈춘다', () => {
    const brain = new CatBrain(map, goodStreetDay, never);
    const at = { ...beside(brain) };
    const sim = new Sim(brain, () => [pv('a', at)]);
    sim.step();
    brain.react('rubLegs', 'a', sim.now);
    sim.runFor(500);
    expect(brain.state).toBe('rub');
    at.x += 1;
    sim.step();
    expect(brain.state).not.toBe('rub');
  });

  describe.each(['rub', 'greet'] as const)('다가와 비비기 (%s)', (purpose) => {
    function rubbing() {
      // 처음 한 번만 비비러 오게 뽑고 그 뒤로는 오지 않는다
      let first = purpose === 'rub';
      const rand = () => {
        const r = first ? 0 : 0.99;
        first = false;
        return r;
      };
      const brain = new CatBrain(map, goodStreetDay, rand);
      const at = { ...beside(brain, 3) };
      const sim = new Sim(brain, () => [pv('a', at, { level: 7 })]);
      if (purpose === 'greet') brain.greet('a', sim.now);
      const untilRub = (maxMs = 15_000) => {
        const end = sim.now + maxMs;
        while (sim.now < end && brain.state !== 'rub') sim.step();
        return brain.state === 'rub';
      };
      const dodge = () => {
        at.x += at.x > brain.pos.x ? -3 : 3;
        sim.step();
      };
      expect(untilRub()).toBe(true);
      sim.runFor(500);
      return { brain, at, sim, untilRub, dodge };
    }

    test('피하면 걸어서 따라오고, 멈춰 서면 다시 끝까지 비빈 뒤 마무리한다', () => {
      const { brain, sim, untilRub, dodge } = rubbing();
      dodge();
      expect(brain.state).toBe('approach');
      expect(untilRub()).toBe(true);
      const from = sim.now;
      while (brain.state === 'rub') sim.step();
      expect(sim.now - from).toBeGreaterThanOrEqual(CAT_TUNING.rubMs);
      expect(untilRub(10_000)).toBe(false);
    });

    test('상대가 걷는 동안은 따라가기만 하고, 움직일 때는 걷는 상태다', () => {
      const { brain, at, sim, dodge } = rubbing();
      dodge();
      for (let t = 0; t < 60; t++) {
        at.x += t % 20 < 10 ? 0.15 : -0.15;
        const before = brain.pos;
        sim.step();
        expect(brain.state).toBe(dist(before, brain.pos) > 0 ? 'approach' : 'idle');
      }
    });

    test('세 번 피하면 포기한다', () => {
      const { brain, untilRub, dodge } = rubbing();
      dodge();
      expect(untilRub()).toBe(true);
      dodge();
      expect(untilRub()).toBe(true);
      dodge();
      expect(brain.targetId).toBeNull();
      expect(untilRub()).toBe(false);
    });
  });

  test('greet: 집사 주민에게 다가가 meow', () => {
    const brain = new CatBrain(map, streetDay, never);
    const a = { x: brain.pos.x + 15, z: brain.pos.z };
    const sim = new Sim(brain, () => [pv('a', a, { level: 7 })]);
    brain.greet('a', sim.now);
    sim.step();
    expect(brain.state).toBe('approach');
    expect(brain.targetId).toBe('a');
    const ev = sim.runUntil((e) => e.type === 'meow', 20_000);
    expect(ev).toEqual({ type: 'meow' });
    expect(dist(brain.pos, a)).toBeLessThan(1.5);
    expect(brain.state).toBe('rub');
  });
});

describe('대기 변주(코 핥기·배 보이기)', () => {
  /** 사람 없이 돌리며 상태가 이어진 구간(ms)을 모은다 */
  function runs(day: string, seed: string, ms: number): Map<string, number[]> {
    const sim = new Sim(new CatBrain(map, day, createRng(seed)), () => []);
    const out = new Map<string, number[]>();
    let cur = sim.brain.state as string;
    let since = sim.now;
    const end = sim.now + ms;
    while (sim.now < end) {
      sim.step();
      if (sim.brain.state === cur) continue;
      out.set(cur, [...(out.get(cur) ?? []), sim.now - since]);
      cur = sim.brain.state;
      since = sim.now;
    }
    return out;
  }

  function toState(sim: Sim, state: string, maxMs = 3_600_000): void {
    const end = sim.now + maxMs;
    while (sim.now < end && sim.brain.state !== state) sim.step();
    expect(sim.brain.state).toBe(state);
  }

  test('기분 좋은 날 자리 근처에서 코 핥기(짧게)·배 보이기(몇 초~십수 초)를 한다', () => {
    const r = runs(goodStreetDay, 'idle-variants', 3_600_000);
    const lick = r.get('lickNose') ?? [];
    const belly = r.get('bellyUp') ?? [];
    expect(lick.length).toBeGreaterThan(0);
    expect(belly.length).toBeGreaterThan(0);
    for (const ms of lick) expect(ms).toBeLessThanOrEqual(2_700);
    for (const ms of belly) {
      expect(ms).toBeGreaterThanOrEqual(5_000);
      expect(ms).toBeLessThanOrEqual(14_100);
    }
  });

  test('기분 나쁜 날에는 배를 보이지 않는다', () => {
    const r = runs(grumpyStreetDay, 'grumpy-belly', 3_600_000);
    expect(r.has('bellyUp')).toBe(false);
    expect(r.has('lickNose')).toBe(true);
  });

  test('배를 보이고 있어도 독점 요청이 오면 바로 안긴다', () => {
    const brain = new CatBrain(map, goodStreetDay, createRng('belly-hold'));
    let players: CatPlayerView[] = [];
    const sim = new Sim(brain, () => players);
    toState(sim, 'bellyUp');
    players = [pv('a', beside(brain, 1))];
    expect(brain.requestExclusive('a', 'hold', sim.now)).toBe(true);
    expect(sim.step()).toContainEqual({
      type: 'exclusiveStart',
      playerId: 'a',
      interaction: 'hold',
    });
    expect(brain.state).toBe('held');
  });

  test('배를 보이고 있을 때 만지면 기존 물기 판정 그대로(반팔 + grumpy 아님 → 반응)', () => {
    const brain = new CatBrain(map, goodStreetDay, createRng('belly-touch'));
    let players: CatPlayerView[] = [];
    const sim = new Sim(brain, () => players);
    toState(sim, 'bellyUp');
    players = [pv('a', beside(brain, 1), { exposed: [] })];
    sim.step();
    const r = brain.react('petHead', 'a', sim.now);
    expect(r.accepted).toBe(true);
    expect(brain.state).toBe('reactPet');
  });

  test('마중·요구가 오면 누운 채로 쫓지 않고 일어나 다가간다', () => {
    const brain = new CatBrain(map, goodStreetDay, createRng('belly-greet'));
    let players: CatPlayerView[] = [];
    const sim = new Sim(brain, () => players);
    toState(sim, 'bellyUp');
    players = [pv('a', beside(brain, 3))];
    brain.greet('a', sim.now);
    sim.step();
    expect(brain.state).toBe('approach');
  });

  test('코 핥기·배 보이기에서 바로 추격으로 넘어가지 않는다(요구를 거친다)', () => {
    for (const seed of ['v1', 'v2', 'v3']) {
      const brain = new CatBrain(map, goodStreetDay, createRng(seed));
      const home = map.catSpots.streetMid ?? { x: 0, z: 0 };
      const sim = new Sim(brain, () => [pv('a', home)]);
      let prev = brain.state as string;
      for (let i = 0; i < 18_000; i++) {
        const ev = sim.step();
        // 틱이 내놓은 상태를 본 뒤에 무시한다(같은 틱에 다가가 요구한 직후의 무시는 요구를 거친 것)
        if (prev === 'lickNose' || prev === 'bellyUp') expect(brain.state).not.toBe('chase');
        for (const e of ev) if (e.type === 'demand') brain.ignoreDemand('a', sim.now);
        prev = brain.state;
      }
    }
  });
});

describe('하루 바뀜', () => {
  test('setDay 뒤 mood·homeSpot이 바뀌고 새 자리로 간다', () => {
    const d1 = streetDay;
    const p1 = dailyCatPlan(d1, map);
    const d2 = findDay((p) => p.homeSpot === 'plaza' && p.mood !== p1.mood);
    const brain = new CatBrain(map, d1, createRng('day'));
    const sim = new Sim(brain, () => []);
    sim.runFor(5_000);
    brain.setDay(d2);
    expect(brain.homeSpot).toBe('plaza');
    expect(brain.mood).toBe(dailyCatPlan(d2, map).mood);
    // 그 뒤 산책을 떠날 수 있으니 2분 안에 한 번 닿는지 본다
    const plaza = map.catSpots.plaza ?? { x: 0, z: 0 };
    const end = sim.now + 120_000;
    while (sim.now < end && dist(brain.pos, plaza) > 0.5) sim.step();
    expect(dist(brain.pos, plaza)).toBeLessThanOrEqual(0.5);
  });

  test('setDay는 진행 중인 독점을 끊지 않는다', () => {
    const brain = new CatBrain(map, streetDay, never);
    const a = beside(brain);
    const sim = new Sim(brain, () => [pv('a', a, { level: 5 })]);
    brain.requestExclusive('a', 'hold', sim.now);
    sim.step();
    expect(brain.state).toBe('held');
    brain.setDay(findDay((p) => p.homeSpot === 'plaza'));
    expect(sim.runFor(10_000)).toEqual([]);
    expect(brain.state).toBe('held');
    expect(brain.targetId).toBe('a');
  });
});

describe('결정성·장시간', () => {
  const KINDS = [
    'pat',
    'petHead',
    'scratchChin',
    'rubLegs',
    'scratchBack',
    'scratchCrown',
    'lapSit',
    'napTogether',
    'giveChuru',
    'giveBugeo',
  ] as const;

  interface Walker {
    id: string;
    pos: Vec2;
    path: Vec2[];
    present: boolean;
    level: number;
  }

  /** 주민 3명이 길을 따라 돌아다니며 아무 상호작용이나 하는 10분짜리 시나리오 */
  function scenario(seed: string, m: MapDef, ticks: number) {
    const rand = createRng(`world:${seed}`);
    const brain = new CatBrain(
      m,
      findDay(() => true, m),
      createRng(`cat:${seed}`),
    );
    const randomSpot = (): Vec2 => {
      for (;;) {
        const p = { x: rand() * m.widthCells, z: rand() * m.depthCells };
        if (isWalkable(m, p)) return p;
      }
    };
    const near = (): Vec2 => {
      for (let i = 0; i < 20; i++) {
        const p = { x: brain.pos.x + (rand() - 0.5) * 8, z: brain.pos.z + (rand() - 0.5) * 8 };
        if (isWalkable(m, p)) return p;
      }
      return randomSpot();
    };
    const walkers: Walker[] = ['a', 'b', 'c'].map((id, i) => ({
      id,
      pos: randomSpot(),
      path: [],
      present: true,
      level: 1 + i * 3,
    }));
    const events: CatEvent[] = [];
    const states = new Set<string>();
    let chased: string | null = null;
    let now = T0;
    for (let t = 0; t < ticks; t++) {
      now += 100;
      for (const w of walkers) {
        if (!w.present) {
          if (rand() < 0.01) w.present = true;
          continue;
        }
        if (w.path.length === 0) {
          w.path = findPath(m, w.pos, rand() < 0.6 ? near() : randomSpot()) ?? [];
        }
        let left = (w.id === chased ? 2.4 : 4) * 0.1;
        while (left > 0 && w.path.length > 0) {
          const next = w.path[0] ?? w.pos;
          const d = dist(w.pos, next);
          if (d <= left) {
            w.pos = next;
            w.path.shift();
            left -= d;
          } else {
            w.pos = {
              x: w.pos.x + ((next.x - w.pos.x) * left) / d,
              z: w.pos.z + ((next.z - w.pos.z) * left) / d,
            };
            left = 0;
          }
        }
        const r = rand();
        const kind = KINDS[Math.floor(rand() * KINDS.length)] ?? 'pat';
        if (r < 0.0005) brain.requestExclusive(w.id, rand() < 0.5 ? 'walk' : 'hold', now);
        else if (r < 0.003) events.push(...brain.endExclusive(w.id, now));
        else if (r < 0.006) events.push(...brain.receiveBugeo(w.id, now));
        else if (r < 0.009)
          events.push(...brain.patResult(w.id, 8 + Math.floor(rand() * 5), 3_000, now));
        else if (r < 0.012) events.push(...brain.touch(w.id, now));
        else if (r < 0.015) events.push(...brain.react(kind, w.id, now).events);
        else if (r < 0.0155) {
          w.present = false;
          w.path = [];
          events.push(...brain.playerLeft(w.id, now));
        } else if (r < 0.016) brain.greet(w.id, now);
      }
      if (t === Math.floor(ticks / 2)) brain.setDay(findDay(() => true, m, 3));
      const ev = brain.tick(
        100,
        now,
        walkers
          .filter((w) => w.present)
          .map((w) => pv(w.id, w.pos, { level: w.level, exposed: ['leftArm'] })),
      );
      for (const e of ev) {
        if (e.type === 'demand' && rand() < 0.5) brain.ignoreDemand(e.playerId, now);
        if (e.type === 'chaseStart') chased = e.playerId;
        if (e.type === 'chaseEnd') chased = null;
      }
      events.push(...ev);
      states.add(brain.state);
      if (brain.state !== 'held' && !isWalkable(m, brain.pos)) {
        throw new Error(`통행 불가 위치 ${JSON.stringify(brain.pos)} at ${t} (${brain.state})`);
      }
      if (!Number.isFinite(brain.facing)) throw new Error('facing NaN');
    }
    return { events, states, pos: brain.pos, state: brain.state };
  }

  test('같은 시드·같은 입력이면 이벤트 열이 같다', () => {
    const a = scenario('det', map, 3_000);
    const b = scenario('det', map, 3_000);
    expect(a.events.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
  });

  test.each([
    ['parkseung', MAPS.parkseung],
    ['dong101', MAPS.dong101],
  ])('10분(6,000틱) 주민 3명 시나리오: 예외 없음·통행 가능·알려진 상태 (%s)', (_, m) => {
    // 요구는 드물게 굴려지므로 10분 안에 요구가 나오는 시드를 쓴다(난수 순서가 바뀌면 다시 고른다)
    const { events, states } = scenario(`long5:${m.id}`, m, 6_000);
    for (const s of states) expect(CAT_STATE_NAMES).toContain(s);
    expect(states.size).toBeGreaterThan(4);
    const types = new Set(events.map((e) => e.type));
    expect(types.has('demand')).toBe(true);
    expect(types.has('exclusiveStart')).toBe(true);
  });
});

describe('이벤트 짝 불변식', () => {
  /** Start/End가 항상 Start 먼저, 한 번에 하나씩 짝지어 나오는지 확인한다. 어긋나면 설명 문자열 */
  function checkPairs(stream: readonly CatEvent[]): string | null {
    let chase: string | null = null;
    let exclusive: string | null = null;
    for (const [i, e] of stream.entries()) {
      if (e.type === 'chaseStart') {
        if (chase !== null) return `${i}: 추격 중 chaseStart`;
        chase = e.playerId;
      } else if (e.type === 'chaseEnd') {
        if (chase !== e.playerId) return `${i}: 시작 안 된 chaseEnd(${e.playerId})`;
        chase = null;
      } else if (e.type === 'exclusiveStart') {
        if (exclusive !== null) return `${i}: 독점 중 exclusiveStart`;
        exclusive = e.playerId;
      } else if (e.type === 'exclusiveEnd') {
        if (exclusive !== e.playerId) return `${i}: 시작 안 된 exclusiveEnd(${e.playerId})`;
        exclusive = null;
      }
    }
    return null;
  }

  test('모든 메서드를 임의 순서로 불러도 Start가 먼저, End와 짝이 맞는다', () => {
    const ids = ['a', 'b', 'c'];
    for (let run = 0; run < 300; run++) {
      const rand = createRng(`pairs:${run}`);
      const brain = new CatBrain(map, streetDay, run % 3 === 0 ? always : createRng(`cat:${run}`));
      const home = brain.pos;
      const present = new Set(ids);
      const spot = new Map(ids.map((id, i) => [id, { x: home.x + i - 1, z: home.z + 1.5 }]));
      const stream: CatEvent[] = [];
      let now = T0;
      for (let k = 0; k < 400; k++) {
        const id = ids[Math.floor(rand() * ids.length)] ?? 'a';
        const r = rand();
        if (r < 0.35) {
          now += 100;
          const players = ids
            .filter((p) => present.has(p))
            .map((p) => pv(p, spot.get(p) ?? home, { level: 5, exposed: ['neck'] }));
          stream.push(...brain.tick(100, now, players));
        } else if (r < 0.45) brain.ignoreDemand(brain.targetId ?? id, now);
        else if (r < 0.52) stream.push(...brain.receiveBugeo(id, now));
        else if (r < 0.6) stream.push(...brain.patResult(brain.targetId ?? id, 10, 2_000, now));
        else if (r < 0.66) brain.requestExclusive(id, rand() < 0.5 ? 'walk' : 'hold', now);
        else if (r < 0.71) stream.push(...brain.endExclusive(brain.targetId ?? id, now));
        else if (r < 0.75) {
          present.delete(id);
          stream.push(...brain.playerLeft(id, now));
        } else if (r < 0.8) present.add(id);
        else if (r < 0.85) stream.push(...brain.touch(id, now));
        else if (r < 0.9) brain.greet(id, now);
        else if (r < 0.95) brain.setDay(findDay(() => true, map, Math.floor(rand() * 5)));
        else now += Math.floor(rand() * 70_000);
      }
      expect(checkPairs(stream), `run ${run}`).toBeNull();
    }
  });
});

test('독점 종류는 exclusive 정의에서 나온다', () => {
  const kinds: ExclusiveKind[] = ['walk', 'hold'];
  expect(kinds.every((k) => INTERACTIONS[k].exclusive)).toBe(true);
  // @ts-expect-error 독점이 아닌 상호작용은 독점 요청이 될 수 없다
  const notExclusive: ExclusiveKind = 'pat';
  expect(notExclusive).toBe('pat');
});

describe('마이룸에 초대된 씅질이', () => {
  const layout: PlacedFurniture[] = [
    { id: 'furn_bed', x: 1, z: 1, rot: 0 },
    { id: 'furn_sofa', x: 7, z: 1, rot: 0 },
    { id: 'furn_cat_tower', x: 10, z: 8, rot: 0 },
    { id: 'furn_bookshelf', x: 4, z: 3, rot: 0 },
  ];
  const homeOf = (items: readonly PlacedFurniture[]): GuestHome => ({
    layout: items,
    occupied: new Set(),
    maps: createHomeMaps(items),
  });
  const guest = (home: GuestHome, rand: string | (() => number)) =>
    new CatBrain(
      home.maps.cat,
      grumpyStreetDay,
      typeof rand === 'string' ? createRng(rand) : rand,
      Infinity,
      home,
    );
  /** 서버가 하듯 배치·앉은 사람을 바꾸고 알린다 */
  function change(
    home: GuestHome,
    sim: Sim,
    next: { layout?: readonly PlacedFurniture[]; seats?: readonly string[] },
  ) {
    home.layout = next.layout ?? home.layout;
    if (next.seats) home.occupied = new Set(next.seats);
    home.maps.setLayout(home.layout, home.occupied);
    sim.brain.homeChanged(sim.now);
  }
  const seatOf = (home: GuestHome, key: string): SeatSpot => {
    const seat = seatByKey(homeSeats(home.layout), key);
    if (!seat) throw new Error(`${key} 자리가 없다`);
    return seat;
  };
  function toSpot(sim: Sim, pred: (key: string) => boolean = () => true): string {
    for (let i = 0; i < 20_000; i++) {
      sim.step();
      if (sim.brain.spot !== '' && pred(sim.brain.spot)) return sim.brain.spot;
    }
    throw new Error('가구 자리에 가지 않음');
  }

  test('문 앞에서 시작해 침대·소파·캣타워·숨숨집에서 쉬고 스크래처를 긁는다', () => {
    const home = homeOf([
      ...layout,
      { id: 'furn_cat_house', x: 8, z: 5, rot: 0 },
      { id: 'furn_scratcher', x: 2, z: 6, rot: 0 },
    ]);
    const brain = guest(home, 'guest');
    expect(brain.pos).toEqual(home.maps.cat.spawn);
    const sim = new Sim(brain, () => []);
    const states = new Map<string, Set<string>>();
    for (let i = 0; i < 12_000; i++) {
      sim.step();
      if (brain.spot === '') continue;
      const id = brain.spot.split(':')[0] ?? '';
      states.set(id, (states.get(id) ?? new Set()).add(brain.state));
    }
    expect([...states.keys()].sort()).toEqual([
      'furn_bed',
      'furn_cat_house',
      'furn_cat_tower',
      'furn_scratcher',
      'furn_sofa',
    ]);
    expect([...(states.get('furn_scratcher') ?? [])]).toEqual(['scratch']);
    expect([...(states.get('furn_cat_house') ?? [])].sort()).toEqual(['loaf', 'nap']);
    expect(states.get('furn_bed')).toContain('nap');
  });

  test('긁기는 몇 초면 끝나고 그 자리를 떠난다', () => {
    const home = homeOf([{ id: 'furn_scratcher', x: 5, z: 4, rot: 0 }]);
    const sim = new Sim(guest(home, 'scratch'), () => []);
    toSpot(sim);
    const at = sim.now;
    while (sim.brain.spot !== '') {
      expect(sim.brain.state).toBe('scratch');
      sim.step();
    }
    expect(sim.now - at).toBeGreaterThanOrEqual(4_000);
    expect(sim.now - at).toBeLessThanOrEqual(7_200);
    expect(sim.brain.state).toBe('wander');
  });

  test('기분 나쁜 날에도 기분이 좋고, 요구·추격·물기·하악질을 하지 않는다', () => {
    const brain = guest(homeOf(layout), always);
    expect(brain.mood).toBe('good');
    const sim = new Sim(brain, () => [
      pv('a', { x: brain.pos.x, z: brain.pos.z }, { exposed: ['neck', 'leftArm'] }),
    ]);
    sim.runFor(60_000);
    for (let i = 0; i < 20; i++) {
      sim.runFor(3_000);
      expect(brain.react('petHead', 'a', sim.now)).toEqual({ events: [], accepted: true });
    }
    expect(sim.log.map((l) => l.e.type)).toEqual([]);
    brain.setDay(streetDay);
    expect(brain.mood).toBe('good');
  });

  test('배치·앉은 사람·상호작용이 마구 바뀌어도 자리는 새지 않고, 자리가 아니면 가구 위에 멈추지 않는다', () => {
    const rand = createRng('leaks');
    const pick = (n: number) => Math.floor(rand() * n);
    let onSpot = 0;
    let moved = 0;
    let still = 0;
    for (let run = 0; run < 25; run++) {
      const shuffled = () =>
        sanitizeLayout(
          FURNITURE.filter(() => rand() < 0.5).map((f) => ({
            id: f.id,
            x: 1 + pick(10),
            z: 1 + pick(8),
            rot: pick(4) as FurnitureRot,
          })),
        );
      const home = homeOf(shuffled());
      const brain = guest(home, `leaks:${run}`);
      const person = { stand: { x: 6, z: 7.5 }, seat: '' };
      const sim = new Sim(brain, () => {
        const seat = person.seat ? seatOf(home, person.seat) : null;
        return [
          seat
            ? pv('a', seat, { level: 7, stand: person.stand })
            : pv('a', person.stand, { level: 7 }),
        ];
      });
      for (let i = 0; i < 3_000; i++) {
        const r = rand();
        if (r < 0.004) {
          person.seat = '';
          change(home, sim, { layout: shuffled(), seats: [] });
        } else if (r < 0.015) {
          const seats = homeSeats(home.layout).filter((s) => dist(s, brain.pos) >= 0.6);
          person.seat = seats[pick(seats.length)]?.key ?? '';
          change(home, sim, { seats: [person.seat] });
        } else if (r < 0.02) {
          const kinds = [
            'petHead',
            'pat',
            'giveBugeo',
            'rubLegs',
            'lapSit',
            'napTogether',
          ] as const;
          brain.react(kinds[pick(kinds.length)] ?? 'pat', 'a', sim.now);
        } else if (r < 0.022) {
          person.seat = '';
          change(home, sim, { seats: [] });
          brain.requestExclusive('a', rand() < 0.5 ? 'walk' : 'hold', sim.now);
        } else if (r < 0.024) brain.endExclusive('a', sim.now);
        else if (r < 0.026) brain.greet('a', sim.now);
        const before = brain.pos;
        sim.step();
        if (dist(before, brain.pos) > 0.05) moved++;
        const where = `${run}/${i} ${brain.state} ${brain.spot}`;
        if (brain.targetId === null) expect(isWalkable(home.maps.cat, brain.pos), where).toBe(true);
        if (brain.spot !== '') {
          onSpot++;
          const spot = guestSpotByKey(home.layout, brain.spot);
          expect(spot, where).not.toBeNull();
          expect(dist(brain.pos, spot?.at ?? person.stand), where).toBeLessThan(1e-9);
          expect(brain.facing, where).toBe(spot?.ry);
          expect(brain.targetId, where).toBeNull();
          expect(['wander', 'approach', 'follow', 'held', 'lapSit', 'bellyNap']).not.toContain(
            brain.state,
          );
        } else if (['nap', 'loaf', 'groom', 'lickNose', 'idle'].includes(brain.state)) {
          // 하던 일이 끊긴 바로 그 틱만 빼고
          still = isWalkable(home.maps.walk, brain.pos) ? 0 : still + 1;
          expect(still, where).toBeLessThan(2);
        } else expect(brain.state, where).not.toBe('scratch');
      }
    }
    expect(onSpot).toBeGreaterThan(10_000);
    expect(moved).toBeGreaterThan(5_000);
  });

  describe('사람이 앉으면', () => {
    const bed = { id: 'furn_bed', x: 1, z: 1, rot: 0 } as const;
    const sofa = { id: 'furn_sofa', x: 7, z: 1, rot: 0 } as const;

    test('네 번에 세 번쯤 곧바로 옆자리로 오고, 옆에서는 더 오래 머문다', () => {
      let beside = 0;
      const RUNS = 300;
      const stays = { beside: [] as number[], alone: [] as number[] };
      const stay = (sim: Sim) => {
        const at = sim.now;
        const key = sim.brain.spot;
        while (sim.brain.spot === key) sim.step();
        return sim.now - at;
      };
      for (let i = 0; i < RUNS; i++) {
        const home = homeOf([bed, sofa, ...layout.slice(2)]);
        const seat = seatOf(home, 'furn_bed:1');
        const sim = new Sim(guest(home, `beside:${i}`), () => [
          pv('a', seat, { stand: { x: 3.5, z: 2.5 }, level: 7 }),
        ]);
        change(home, sim, { seats: ['furn_bed:1'] });
        // 첫 결정이 옆자리가 아니면 다른 일을 하느라 이 시간 안에는 못 온다
        for (let n = 0; n < 60 && sim.brain.spot === ''; n++) sim.step();
        if (sim.brain.spot === 'furn_bed:0') {
          beside++;
          if (stays.beside.length < 30) stays.beside.push(stay(sim));
        } else if (stays.alone.length < 30) {
          const key = toSpot(sim);
          if (key !== 'furn_bed:0') stays.alone.push(stay(sim));
        }
      }
      expect(beside / RUNS).toBeGreaterThan(0.65);
      expect(beside / RUNS).toBeLessThan(0.9);
      const mean = (xs: number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;
      expect(stays.alone.length).toBeGreaterThan(5);
      expect(mean(stays.beside)).toBeGreaterThan(mean(stays.alone) * 2);
    });

    test('가던 자리에 먼저 앉으면 그 자리로 가지 않는다', () => {
      const home = homeOf([{ id: 'furn_armchair', x: 2, z: 2, rot: 0 }, sofa]);
      const sim = new Sim(guest(home, 'taken'), () => []);
      const spot = () => sim.brain.spot;
      // 1인 소파 앞까지 걸어온 순간에 앉는다
      for (;;) {
        toSpot(sim, (key) => key.startsWith('furn_sofa'));
        while (spot() !== '') sim.step();
        while (spot() === '' && dist(sim.brain.pos, { x: 2.5, z: 2.5 }) > 1.2) sim.step();
        if (spot() === '') break;
      }
      change(home, sim, { seats: ['furn_armchair:0'] });
      const seen = new Set<string>();
      for (let i = 0; i < 3_000; i++) {
        sim.step();
        if (spot()) seen.add(spot().split(':')[0] ?? '');
        expect(Math.floor(sim.brain.pos.x) === 2 && Math.floor(sim.brain.pos.z) === 2).toBe(false);
      }
      expect([...seen]).toEqual(['furn_sofa']);
    });

    test('이미 쉬던 자리 곁에 앉으면 자리를 지키고 더 머문다', () => {
      const home = homeOf([bed]);
      const sim = new Sim(guest(home, 'joined'), () => []);
      toSpot(sim, (key) => key === 'furn_bed:0');
      change(home, sim, { seats: ['furn_bed:1'] });
      for (let i = 0; i < 400; i++) {
        sim.step();
        expect(sim.brain.spot).toBe('furn_bed:0');
      }
    });

    test('앉은 사람에게 막혀 나갈 길이 없으면 자리에 머물다가, 일어나면 나온다', () => {
      // 소파 왼쪽 끝은 벽과 화분에 둘러싸여 가운데 자리로만 드나든다
      const home = homeOf([
        { id: 'furn_sofa', x: 1, z: 1, rot: 0 },
        { id: 'furn_plant', x: 1, z: 2, rot: 0 },
      ]);
      const sim = new Sim(guest(home, 'enclosed'), () => []);
      toSpot(sim, (key) => key === 'furn_sofa:0');
      change(home, sim, { seats: ['furn_sofa:1'] });
      expect(guestSpots(home.layout, home.occupied).map((s) => s.key)).toEqual(['furn_sofa:2']);
      for (let i = 0; i < 2_000; i++) {
        sim.step();
        expect(sim.brain.spot).toBe('furn_sofa:0');
      }
      change(home, sim, { seats: [] });
      sim.runFor(120_000);
      expect(sim.log).toEqual([]);
      expect(toSpot(sim, (key) => key !== 'furn_sofa:0')).toMatch(/^furn_sofa:/);
    });
  });

  test('쉬던 가구를 옮기거나 치우면 바로 자리를 비우고 바닥으로 내려온다', () => {
    const home = homeOf([{ id: 'furn_cat_tower', x: 3, z: 3, rot: 0 }]);
    const sim = new Sim(guest(home, 'moved'), () => []);
    toSpot(sim);
    // 상관없는 가구가 놓여도 그대로
    const plant = { id: 'furn_plant', x: 8, z: 2, rot: 0 } as const;
    change(home, sim, { layout: [...home.layout, plant] });
    expect(sim.brain.spot).toBe('furn_cat_tower:0');
    // 같은 칸에 다른 올라앉는 가구가 놓였다
    change(home, sim, { layout: [plant, { id: 'furn_desk', x: 3, z: 3, rot: 0 }] });
    expect(sim.brain.spot).toBe('');
    sim.step();
    expect(sim.brain.state).toBe('wander');
  });

  test('쓰다듬기·간식은 가구 위에서 그대로 받고, 숨숨집·스크래처에서는 나와서 받는다', () => {
    const player = () => [pv('a', { x: 5.5, z: 6 }, { level: 7 })];
    const at = (id: string): Sim => {
      const sim = new Sim(guest(homeOf([{ id, x: 5, z: 3, rot: 0 }]), `react:${id}`), player);
      toSpot(sim);
      return sim;
    };
    for (const kind of ['petHead', 'giveChuru'] as const) {
      const sim = at('furn_cat_tower');
      const { pos } = sim.brain;
      expect(sim.brain.react(kind, 'a', sim.now).accepted).toBe(true);
      sim.runFor(INTERACTIONS[kind].durationMs - 200);
      expect(sim.brain).toMatchObject({ spot: 'furn_cat_tower:0', pos });
      expect(sim.brain.state).toBe(INTERACTIONS[kind].catReaction);
    }
    for (const id of ['furn_cat_house', 'furn_scratcher']) {
      const sim = at(id);
      const { pos, place } = sim.brain;
      expect(dist(pos, place)).toBeGreaterThan(0.4);
      sim.brain.react('petHead', 'a', sim.now);
      expect(sim.brain).toMatchObject({ spot: '', state: 'reactPet', pos, place: pos });
    }
    const lap = at('furn_cat_tower');
    lap.brain.react('lapSit', 'a', lap.now);
    expect(lap.brain).toMatchObject({ spot: '', state: 'lapSit' });
    const held = at('furn_cat_tower');
    held.brain.requestExclusive('a', 'hold', held.now);
    expect(held.runUntil((e) => e.type === 'exclusiveStart', 3_000)).not.toBeNull();
    expect(held.brain).toMatchObject({ spot: '', state: 'held' });
  });
});

describe('앉은 주민', () => {
  const bench = mapSeats(MAPS.parkseung)[0];
  if (!bench) throw new Error('벤치가 없다');
  const stand = { x: bench.x, z: bench.z + 1.6 };
  const near = findDay((p) => {
    const home = map.catSpots[p.homeSpot];
    return home !== undefined && dist(home, bench) < 5 && p.mood !== 'grumpy';
  });

  test('벤치에 앉은 주민에게도 다가와 요구하고, 무시하면 쫓는다', () => {
    expect(isWalkable(map, bench)).toBe(false);
    const brain = new CatBrain(map, near, always);
    const sim = new Sim(brain, () => [pv('a', bench, { stand })]);
    expect(sim.runUntil((e) => e.type === 'demand', 20_000)).not.toBeNull();
    expect(dist(brain.pos, bench)).toBeLessThan(1.1);
    brain.ignoreDemand('a', sim.now);
    expect(sim.step()).toContainEqual({ type: 'chaseStart', playerId: 'a' });
  });

  test('마중 나와 비비고, 무릎에 올랐다가 일어나면 벤치가 아닌 주민 곁에 내려선다', () => {
    const brain = new CatBrain(map, near, never);
    const me = { seated: true };
    const sim = new Sim(brain, () => [
      me.seated ? pv('a', bench, { stand, level: 6 }) : pv('a', stand, { level: 6 }),
    ]);
    sim.step();
    brain.greet('a', sim.now);
    expect(sim.runUntil((e) => e.type === 'meow', 20_000)).not.toBeNull();
    expect(brain.state).toBe('rub');
    sim.runFor(5_000);
    expect(brain.react('lapSit', 'a', sim.now).accepted).toBe(true);
    sim.runFor(5_000);
    expect(brain).toMatchObject({ state: 'lapSit', pos: { x: bench.x, z: bench.z } });
    me.seated = false;
    sim.step();
    expect(brain.state).not.toBe('lapSit');
    expect(isWalkable(map, brain.pos)).toBe(true);
    expect(brain.pos.z).toBeGreaterThan(bench.z);
    expect(findPath(map, brain.pos, map.spawn)).not.toBeNull();
  });

  test('앉은 채 안기에 뽑히면 서 있던 곳에서 안긴다', () => {
    const brain = new CatBrain(map, near, never);
    const sim = new Sim(brain, () => [pv('a', bench, { stand, level: 5 })]);
    brain.requestExclusive('a', 'hold', sim.now);
    sim.step();
    expect(brain).toMatchObject({ state: 'held', pos: stand });
  });
});
