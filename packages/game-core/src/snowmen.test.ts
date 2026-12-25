import { ROLL_MAX_RADIUS, ROLL_MIN_RADIUS, type MapDef } from '@psv/shared';
import { describe, expect, test } from 'vitest';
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
    portals: [{ to: 'parkseung', at: { x: 18.5, z: 18.5 } }],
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
  expect(stackTarget([full, far, near, nearer], at)).toBe(nearer);
  expect(stackTarget([full, far], at)).toBeNull();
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
