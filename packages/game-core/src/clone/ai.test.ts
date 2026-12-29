import { CLONE_MAPS, CLONE_TUNING, isWalkable, type CloneAction } from '@psv/shared';
import { describe, expect, test } from 'vitest';
import { findPath, nearestWalkable } from '../pathfinding';
import { createRng } from '../rng';
import { canStand } from '../walk';
import { createCloneAi } from './ai';
import {
  cloneBowlNear,
  cloneTicks,
  createCloneMotion,
  stepCloneMotion,
  type CloneMotion,
} from './motion';
import { createCloneNav, pickCloneSpots } from './nav';
import { TEST_MAP } from './testMap';

const { tickMs, move, clones, bugeo } = CLONE_TUNING;
const STEP = (move.walkSpeed * tickMs) / 1000;
const FIVE_MIN = cloneTicks(5 * 60_000);
const MAPS = [TEST_MAP, ...Object.values(CLONE_MAPS)];

/** 사람 없이 분신만 둔다. 틱마다 onTick에 지금과 직전의 몸을 준다 */
function roam(
  map: (typeof MAPS)[number],
  seed: number,
  ticks: number,
  onTick: (cats: readonly CloneMotion[], before: readonly CloneMotion[], tick: number) => void,
): { paths: number } {
  const random = createRng(seed);
  const nav = createCloneNav(map);
  const cats = pickCloneSpots(map, nav, clones.count, clones.spawn, random).map((at) =>
    createCloneMotion(at, random() * Math.PI),
  );
  let free = true;
  let paths = 0;
  const takePath = () => {
    if (!free) return false;
    free = false;
    paths++;
    return true;
  };
  const ais = cats.map(() => createCloneAi({ map, nav, cats, takePath }, random));
  for (let t = 0; t < ticks; t++) {
    free = true;
    const before = cats.map((c) => ({ ...c }));
    cats.forEach((c, i) => {
      const input = ais[i]!.think(c);
      expect(input.run).toBe(false);
      expect(input.act).not.toBe('punch');
      stepCloneMotion(map, c, input);
    });
    onTick(cats, before, t);
  }
  return { paths };
}

test.each(MAPS)('분신이 다니는 칸이 모두 이어지고 네 그릇에 닿는다 ($name)', (map) => {
  const nav = createCloneNav(map);
  const bowls = map.bowls.map((b) => nearestWalkable(nav, b)!);
  for (const at of bowls) expect(cloneBowlNear(map, at)).not.toBeNull();
  for (let cz = 0; cz < nav.depthCells; cz += 2)
    for (let cx = 0; cx < nav.widthCells; cx += 2) {
      const at = { x: (cx + 0.5) * nav.cellSize, z: (cz + 0.5) * nav.cellSize };
      if (isWalkable(nav, at))
        expect(findPath(nav, bowls[0]!, at), JSON.stringify(at)).toBeTruthy();
    }
});

describe.each(MAPS)('5분 동안 돌아다니기 ($name)', (map) => {
  const seen = new Map<CloneAction, number>();
  const visits = Array<number>(12).fill(0);
  const bowls = new Set<number>();
  const headings = Array<number>(16).fill(0);
  const walks: number[] = [];
  /** 한 번 먹을 때마다 걸린 틱 */
  const meals: number[] = [];
  let broken = 0;
  let slowSteps = 0;
  let walked = 0;
  let together = 0;
  let rested = 0;
  let sameBeat = 0;
  let longestStill = 0;
  let paths = 0;
  for (const seed of [1, 2]) {
    const walking = Array<number>(clones.count).fill(0);
    const still = Array<number>(clones.count).fill(0);
    const eating = Array<number>(clones.count).fill(0);
    paths += roam(map, seed, FIVE_MIN, (cats, before) => {
      let started = 0;
      cats.forEach((c, i) => {
        const p = before[i]!;
        seen.set(c.action, (seen.get(c.action) ?? 0) + 1);
        if (c.action === 'eat') eating[i]!++;
        else if (eating[i]) meals.push(eating[i]!);
        if (c.action !== 'eat') eating[i] = 0;
        if (!canStand(map, c.x, c.z) || !Number.isFinite(c.ry)) broken++;
        const cell = Math.floor((c.x / 40) * 4) + 4 * Math.floor((c.z / 30) * 3);
        visits[cell]!++;
        if (c.action === 'walk') {
          walked++;
          if (Math.hypot(c.x - p.x, c.z - p.z) < STEP - 1e-9) slowSteps++;
          const angle = Math.atan2(c.x - p.x, c.z - p.z) / (Math.PI * 2) + 0.5;
          headings[Math.floor(angle * 16) % 16]!++;
          if (p.action !== 'walk') started++;
          walking[i]!++;
          still[i] = 0;
          return;
        }
        if (walking[i]) walks.push(walking[i]!);
        walking[i] = 0;
        rested++;
        still[i]!++;
        longestStill = Math.max(longestStill, still[i]!);
        if (c.action === 'eat' && p.action !== 'eat') {
          bowls.add(cloneBowlNear(map, c)!);
        }
        // 그릇 앞은 원래 모이는 곳이라 뺀다
        if (
          cloneBowlNear(map, c) === null &&
          cats.some((o) => o !== c && o.action !== 'walk' && Math.hypot(o.x - c.x, o.z - c.z) < 0.7)
        )
          together++;
      });
      if (started > 4) sameBeat++;
    }).paths;
  }

  test('벽에 들어가거나 끼거나 비비지 않는다', () => {
    expect(broken).toBe(0);
    expect(slowSteps / walked).toBeLessThan(0.001);
    // 오래 있기를 두 번 잇는 것보다 길게 서 있으면 끼인 것이다
    expect(longestStill).toBeLessThan(cloneTicks(clones.lingerMs[1] * 2));
  });

  test('사람도 낼 수 있는 동작만 섞어 쓴다', () => {
    expect([...seen.keys()].sort()).toEqual(['eat', 'groom', 'idle', 'loaf', 'walk']);
    const total = [...seen.values()].reduce((a, b) => a + b);
    expect(seen.get('walk')! / total).toBeGreaterThan(0.1);
    expect(seen.get('walk')! / total).toBeLessThan(0.95);
  });

  test('네 그릇에 모두 가끔 들러 끝까지 먹는다', () => {
    expect(bowls.size).toBe(4);
    const whole = cloneTicks(bugeo.eatMs);
    expect(Math.max(...meals)).toBe(whole);
    expect(meals.filter((ticks) => ticks === whole).length).toBeGreaterThan(meals.length / 2);
    // 길찾기는 걷기 시작할 때 한 번까지다
    expect(paths).toBeLessThanOrEqual(walks.length + clones.count * 2);
  });

  test('한곳에 몰리거나 겹쳐 서지 않고, 온갖 방향으로 걷는다', () => {
    const even = visits.reduce((a, b) => a + b) / visits.length;
    for (const n of visits) {
      expect(n).toBeGreaterThan(even * 0.15);
      expect(n).toBeLessThan(even * 3);
    }
    expect(together / rested).toBeLessThan(0.1);
    // 22.5도씩 나눈 어느 쪽도 비거나 유난히 많지 않다
    for (const n of headings) {
      expect(n).toBeGreaterThan((walked / 16) * 0.25);
      expect(n).toBeLessThan((walked / 16) * 2.5);
    }
  });

  test('걷는 시간이 저마다 다르고 같은 박자로 움직이지 않는다', () => {
    expect(new Set(walks).size).toBeGreaterThan(20);
    expect(sameBeat / FIVE_MIN).toBeLessThan(0.01);
  });
});

// 분신이 한 번도 내지 않는 모양이 있으면, 사람이 그것을 한 번 내는 순간 정체가 드러난다
test('사람이 어쩌다 내는 모양을 분신도 낸다', () => {
  const shapes = new Map<string, number>();
  const count = (shape: string) => shapes.set(shape, (shapes.get(shape) ?? 0) + 1);
  for (const seed of [1, 2, 3, 4]) {
    const since = Array<number>(clones.count).fill(0);
    const firstWalk = Array<boolean>(clones.count).fill(true);
    const still = Array<number>(clones.count).fill(0);
    roam(TEST_MAP, seed, FIVE_MIN, (cats, before) =>
      cats.forEach((c, i) => {
        const p = before[i]!;
        if (c.action !== p.action) {
          count(`${p.action}>${c.action}`);
          if (p.action === 'walk' && since[i]! <= 3) count('짧은 걸음');
          if (p.action === 'eat' && since[i]! < cloneTicks(bugeo.eatMs)) count('먹다 말기');
          since[i] = 0;
        }
        since[i]!++;
        if (c.action !== 'walk') {
          if (++still[i]! === cloneTicks(20_000)) count('20초 넘게 제자리');
          return;
        }
        if (!firstWalk[i] && still[i]! > 0 && still[i]! <= 7) count('짧은 멈춤');
        still[i] = 0;
        firstWalk[i] = false;
        if (since[i]! <= 3 && p.dir !== null && p.dir !== c.dir) count('출발하자마자 고쳐 잡기');
      }),
    );
  }
  const actions = ['idle', 'groom', 'loaf', 'eat'];
  const expected = [
    ...actions.flatMap((a) => [`walk>${a}`, `${a}>walk`, `idle>${a}`, `${a}>idle`]),
    'groom>loaf',
    'loaf>groom',
    '짧은 걸음',
    '짧은 멈춤',
    '먹다 말기',
    '20초 넘게 제자리',
    '출발하자마자 고쳐 잡기',
  ].filter((shape) => shape !== 'idle>idle');
  for (const shape of expected) expect(shapes.get(shape) ?? 0, shape).toBeGreaterThan(0);
});

test('같은 난수면 똑같이 움직인다', () => {
  const trace = () => {
    const at: number[] = [];
    roam(TEST_MAP, 5, 500, (cats) => at.push(...cats.map((c) => c.x + c.z)));
    return at;
  };
  expect(trace()).toEqual(trace());
});

test('길을 못 찾는 틱에는 그릇 대신 그냥 걷는다', () => {
  const random = createRng(3);
  const nav = createCloneNav(TEST_MAP);
  const cat = createCloneMotion({ x: 20, z: 8 }, 0);
  const ai = createCloneAi({ map: TEST_MAP, nav, cats: [cat], takePath: () => false }, random);
  let walked = 0;
  for (let t = 0; t < 5000; t++) {
    const input = ai.think(cat);
    stepCloneMotion(TEST_MAP, cat, input);
    if (cat.action === 'walk') walked++;
  }
  expect(walked).toBeGreaterThan(1000);
});
