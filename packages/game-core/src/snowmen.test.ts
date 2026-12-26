import {
  isWalkable,
  MAPS,
  ROLL_MAX_RADIUS,
  ROLL_MIN_RADIUS,
  SNOWMAN_MIN_RADIUS,
  SNOWMEN_MAX,
  type MapDef,
  type Vec2,
} from '@psv/shared';
import { describe, expect, test } from 'vitest';
import { findPath } from './pathfinding';
import {
  dropSpot,
  rolledRadius,
  snowmanFits,
  snowmanTargets,
  stackedRadius,
  stackTarget,
} from './snowmen';

/** '.'만 다닐 수 있는 눈밭. 스폰은 (1.5, 1.5), 포털은 (18.5, 18.5) */
function field(blocked: (x: number, z: number) => boolean = () => false): MapDef {
  const n = 20;
  return {
    id: 'xmas',
    widthCells: n,
    depthCells: n,
    cellSize: 1,
    blocked: Array.from({ length: n }, (_, z) =>
      Array.from({ length: n }, (_, x) => (blocked(x, z) ? '#' : '.')).join(''),
    ),
    spawn: { x: 1.5, z: 1.5 },
    minigameEntrances: [],
    catSpots: {},
    hideSpots: [],
    decorationSlots: [],
    statue: null,
    props: [],
    portals: [{ to: 'parkseung', at: { x: 18.5, z: 18.5 }, rotY: Math.PI }],
    houses: [],
    snow: { warm: [] },
    surfaces: [],
  };
}
const at = { x: 10.5, z: 10.5 };
const dist = (a: { x: number; z: number }, b: { x: number; z: number }) =>
  Math.hypot(a.x - b.x, a.z - b.z);

test('걸은 만큼 커지고 0.8m에서 멈춘다', () => {
  expect(rolledRadius(ROLL_MIN_RADIUS, 4)).toBeCloseTo(0.32, 5);
  expect(rolledRadius(ROLL_MIN_RADIUS, 1000)).toBe(ROLL_MAX_RADIUS);
});

test('손이 닿는 덜 쌓인 눈사람 중 가장 가까운 것에, 아랫단의 0.85배까지만 쌓는다', () => {
  const full = { x: 10.5, z: 11, balls: [0.5, 0.4, 0.3] };
  const near = { x: 10.5, z: 12, balls: [0.5] };
  const nearer = { x: 10.5, z: 9.5, balls: [0.5, 0.4] };
  const far = { x: 10.5, z: 12.8, balls: [0.5] };
  expect(stackTarget(field(), [full, far, near, nearer], at)).toBe(nearer);
  expect(stackTarget(field(), [full, far], at)).toBeNull();
  // 벽 너머의 것에는 쌓지 못한다
  const walled = field((_, z) => z === 11);
  expect(stackTarget(walled, [near], at)).toBeNull();
  expect(stackTarget(walled, [near, nearer], at)).toBe(nearer);
  expect(stackedRadius([0.5], 0.8)).toBeCloseTo(0.425, 5);
  expect(stackedRadius([0.5, 0.4], 0.22)).toBe(0.22);
});

describe('놓을 자리', () => {
  test('비어 있으면 바로 앞', () => {
    const spot = dropSpot(field(), at, Math.PI / 2, 0.5, [])!;
    expect(spot.x).toBeCloseTo(11.5, 5);
    expect(spot.z).toBeCloseTo(10.5, 5);
  });

  test('앞이 벽이거나 다른 눈사람이면 겹치지 않는 가까운 빈 곳', () => {
    const map = field((x) => x === 11);
    const spot = dropSpot(map, at, Math.PI / 2, 0.5, [])!;
    expect(snowmanFits(map, spot, 0.5)).toBe(true);
    // 벽 너머로 넘기지 않는다
    expect(spot.x).toBeLessThan(11);

    const other = { x: 11.5, z: 10.5, balls: [0.8, 0.6, 0.5] };
    const beside = dropSpot(field(), at, Math.PI / 2, 0.5, [other])!;
    expect(dist(beside, other)).toBeGreaterThanOrEqual(1.3);
  });

  test('포털과 스폰 앞은 비우고, 사방이 막히면 null', () => {
    const portal = { x: 18.5, z: 18.5 };
    const spot = dropSpot(field(), { x: 16, z: 18.5 }, Math.PI / 2, 0.3, [])!;
    expect(dist(spot, portal)).toBeGreaterThanOrEqual(2.3);
    const bySpawn = dropSpot(field(), { x: 1.5, z: 1.5 }, 0, 0.3, [])!;
    expect(dist(bySpawn, { x: 1.5, z: 1.5 })).toBeGreaterThanOrEqual(2.3);
    expect(
      dropSpot(
        field((x, z) => x !== 10 || z !== 10),
        at,
        0,
        0.5,
        [],
      ),
    ).toBeNull();
  });

  test('씅질이가 머무는 자리에는 놓지 않는다', () => {
    const cat = { x: 11.5, z: 10.5 };
    const map = { ...field(), catSpots: { plaza: cat } };
    const spot = dropSpot(map, at, Math.PI / 2, 0.5, [])!;
    expect(dist(spot, cat)).toBeGreaterThanOrEqual(1.7);
  });

  test('맵 가장자리 밖으로 걸치지 않는다', () => {
    expect(snowmanFits(field(), { x: 0.4, z: 10 }, 0.5)).toBe(false);
    expect(snowmanFits(field(), { x: 0.6, z: 10 }, 0.5)).toBe(true);
  });
});

test('맞는 몸은 단마다 위로 쌓인다', () => {
  const [low, high] = snowmanTargets({ x: 1, z: 2, balls: [0.5, 0.3] }, 1);
  expect(low).toMatchObject({ r: 0.5, y0: 1, y1: 2 });
  expect(high?.y0).toBe(2);
  expect(high?.y1).toBeCloseTo(2.6, 5);
});

describe('길막기', () => {
  const map = MAPS.xmas;
  const { fire, cocoa } = map.treats!;
  type Placed = Vec2 & { balls: readonly number[] };

  test('모닥불의 따뜻한 자리와 핫초코 앞에는 놓지 않는다', () => {
    const { at: warm, radius } = map.snow!.warm[0]!;
    for (let x = 1; x < map.widthCells; x += 0.5)
      for (let z = 1; z < map.depthCells; z += 0.5) {
        const p = { x, z };
        if (!snowmanFits(map, p, SNOWMAN_MIN_RADIUS)) continue;
        expect(dist(p, warm)).toBeGreaterThanOrEqual(radius);
        expect(dist(p, fire)).toBeGreaterThanOrEqual(radius);
        expect(dist(p, cocoa)).toBeGreaterThanOrEqual(2);
      }
  });

  test('한 칸 길은 막지 못하고, 넓은 길도 여럿이 나란히 막지 못한다', () => {
    // x = 10 벽에 z = 9~10 두 칸만 열려 있다
    const gate = field((x, z) => x === 10 && z !== 9 && z !== 10);
    const across = [
      { x: 5.5, z: 10.5 },
      { x: 15.5, z: 10.5 },
    ] as const;
    const plug = { x: 10.5, z: 10, balls: [0.8] };
    expect(walker(gate, [plug])(...across)).toBe(false);
    const spot = dropSpot(gate, { x: 9.2, z: 10 }, Math.PI / 2, 0.8, [])!;
    expect(walker(gate, [{ ...spot, balls: [0.8] }])(...across)).toBe(true);

    // 네 칸 문: 하나는 놓을 수 있지만 마지막 틈은 막지 못한다
    const wide = field((x, z) => x === 10 && (z < 8 || z > 11));
    const placed: Placed[] = [];
    for (let i = 0; i < SNOWMEN_MAX; i++) {
      const from = { x: 9.2, z: 8.2 + (i % 8) * 0.5 };
      const at = dropSpot(wide, from, Math.PI / 2, 0.4, placed);
      if (at) placed.push({ ...at, balls: [0.4] });
    }
    expect(placed.length).toBeGreaterThan(2);
    expect(walker(wide, placed)(...across)).toBe(true);
  });

  test('크리스마스 마을 어디에서 16개를 놓아도 스폰에서 갈 수 있던 곳에 모두 갈 수 있다', () => {
    const goals = [cocoa, ...map.portals.map((p) => p.at), ...Object.values(map.catSpots)];
    const passages = [
      ...map.props.filter((p) => p.kind === 'light_arch').map((p) => p.at),
      ...goals,
    ];
    for (const around of passages)
      for (const radius of [SNOWMAN_MIN_RADIUS, ROLL_MAX_RADIUS]) {
        const placed: Placed[] = [];
        for (let i = 0; i < 64 && placed.length < SNOWMEN_MAX; i++) {
          const angle = (i * Math.PI) / 8;
          const r = 1 + (i % 5) * 0.8;
          const from = { x: around.x + Math.sin(angle) * r, z: around.z + Math.cos(angle) * r };
          if (!isWalkable(map, from)) continue;
          const at = dropSpot(map, from, angle, radius, placed);
          if (at) placed.push({ ...at, balls: [radius] });
        }
        const reaches = walker(map, placed);
        for (const goal of goals)
          expect(reaches(map.spawn, goal), JSON.stringify({ around, radius, goal })).toBe(true);
      }
  });

  /** 화면의 충돌(반지름 × 0.9 + 몸 0.25m)로 눈사람을 피해 걸어갈 수 있는지. 반의반 칸씩 훑는다 */
  function walker(world: MapDef, snowmen: readonly Placed[]) {
    const n = 4;
    const fine: MapDef = {
      ...world,
      cellSize: world.cellSize / n,
      widthCells: world.widthCells * n,
      depthCells: world.depthCells * n,
      blocked: Array.from({ length: world.depthCells * n }, (_, z) =>
        Array.from({ length: world.widthCells * n }, (_, x) => {
          const p = { x: (x + 0.5) / n, z: (z + 0.5) / n };
          const hit = snowmen.some((s) => dist(s, p) < s.balls[0]! * 0.9 + 0.25);
          const stands = [-0.25, 0.25].every((dx) =>
            [-0.25, 0.25].every((dz) => isWalkable(world, { x: p.x + dx, z: p.z + dz })),
          );
          return stands && !hit ? '.' : '#';
        }).join(''),
      ),
    };
    return (from: Vec2, to: Vec2) => findPath(fine, from, to) !== null;
  }
});
