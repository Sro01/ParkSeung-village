import { describe, expect, test } from 'vitest';
import { MAPS, cellOf, isWalkable } from '@psv/shared';
import type { MapDef, Vec2 } from '@psv/shared';
import { findPath } from './pathfinding';
import { createRng } from './rng';

function gridMap(rows: readonly string[]): MapDef {
  const first = rows[0] ?? '';
  return {
    id: 'parkseung',
    widthCells: first.length,
    depthCells: rows.length,
    cellSize: 1,
    blocked: rows,
    spawn: { x: 1.5, z: 1.5 },
    minigameEntrances: [],
    catSpots: { home: { x: 1.5, z: 1.5 } },
    hideSpots: [],
    decorationSlots: [],
    statue: null,
    props: [],
    portals: [],
    houses: [],
    surfaces: [],
  };
}

/** from에서 시작해 경로의 모든 선분을 step 간격으로 표본 조사한 점들 */
function samples(from: Vec2, path: readonly Vec2[], step = 0.25): Vec2[] {
  const out: Vec2[] = [from];
  let a = from;
  for (const b of path) {
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.max(1, Math.ceil(len / step));
    for (let i = 1; i <= n; i++) {
      out.push({ x: a.x + ((b.x - a.x) * i) / n, z: a.z + ((b.z - a.z) * i) / n });
    }
    a = b;
  }
  return out;
}

function expectClear(map: MapDef, from: Vec2, path: readonly Vec2[]): void {
  const bad = samples(from, path).filter((p) => !isWalkable(map, p));
  expect(bad).toEqual([]);
}

function randomWalkable(map: MapDef, rand: () => number): Vec2 {
  for (;;) {
    const p = { x: rand() * map.widthCells, z: rand() * map.depthCells };
    if (isWalkable(map, p)) return p;
  }
}

describe('findPath', () => {
  test('A*: 집을 돌아가는 경로, 모든 점 통행 가능', () => {
    const map = MAPS.parkseung;
    const from = { x: 14.5, z: 20.5 }; // 도로
    const to = { x: 14.5, z: 2.5 }; // 북쪽 첫 집(x 11~17, z 4~10) 뒤
    expect(samples(from, [to]).every((p) => isWalkable(map, p))).toBe(false);
    const path = findPath(map, from, to);
    expect(path).not.toBeNull();
    if (!path) return;
    expect(path.at(-1)).toEqual(to);
    expect(path.length).toBeGreaterThan(1);
    expect(path.every((p) => isWalkable(map, p))).toBe(true);
    expectClear(map, from, path);
  });

  test('A*: 도달 불가면 null', () => {
    const map = gridMap(['#######', '#..#..#', '#..#..#', '#######']);
    expect(findPath(map, { x: 1.5, z: 1.5 }, { x: 5.5, z: 2.5 })).toBeNull();
  });

  test('시작·끝이 막힌 칸이거나 격자 밖이면 null(보정하지 않는다)', () => {
    const map = MAPS.parkseung;
    expect(findPath(map, { x: 0.5, z: 0.5 }, { x: 20.5, z: 20.5 })).toBeNull();
    expect(findPath(map, { x: 20.5, z: 20.5 }, { x: 14.5, z: 6.5 })).toBeNull();
    expect(findPath(map, { x: -3, z: 20.5 }, { x: 20.5, z: 20.5 })).toBeNull();
  });

  test('대각선은 양옆 칸이 모두 통행 가능할 때만(한쪽만 막혀도 돌아간다)', () => {
    const oneSide = gridMap(['####', '#..#', '##.#', '####']);
    expect(findPath(oneSide, { x: 1.5, z: 1.5 }, { x: 2.5, z: 2.5 })).toEqual([
      { x: 2.5, z: 1.5 },
      { x: 2.5, z: 2.5 },
    ]);
    const bothSides = gridMap(['####', '#.##', '##.#', '####']);
    expect(findPath(bothSides, { x: 1.5, z: 1.5 }, { x: 2.5, z: 2.5 })).toBeNull();
  });

  test('같은 칸이면 길이 1 이하이고 끝점은 목적지', () => {
    const map = MAPS.parkseung;
    const path = findPath(map, { x: 20.2, z: 20.3 }, { x: 20.8, z: 20.9 });
    expect(path).not.toBeNull();
    expect(path?.length).toBeLessThanOrEqual(1);
    expect(path?.at(-1) ?? { x: 20.8, z: 20.9 }).toEqual({ x: 20.8, z: 20.9 });
  });

  test('시야가 트인 직선 도로는 중간 점 없이 한 번에', () => {
    const map = MAPS.parkseung;
    expect(findPath(map, { x: 5.5, z: 20.5 }, { x: 90.5, z: 20.5 })).toEqual([
      { x: 90.5, z: 20.5 },
    ]);
  });

  test('101동 놀이터에서 정자까지 계단을 지나고, 단순화된 선분도 막힌 칸을 안 지난다', () => {
    const map = MAPS.dong101;
    const from = map.catSpots.playground ?? { x: 24.5, z: 27.5 };
    const to = map.catSpots.pavilion ?? { x: 9.5, z: 6.5 };
    const path = findPath(map, from, to);
    expect(path).not.toBeNull();
    if (!path) return;
    expectClear(map, from, path);
    const onStairs = samples(from, path).some((p) => {
      const { cx, cz } = cellOf(map, p);
      return cx >= 8 && cx <= 10 && cz >= 12 && cz <= 17;
    });
    expect(onStairs).toBe(true);
    expect(path.at(-1)).toEqual(to);
  });

  test('무작위 출발·도착 수백 쌍: 단순화된 모든 선분이 통행 가능', () => {
    const rand = createRng('path-fuzz');
    for (const map of [MAPS.parkseung, MAPS.dong101]) {
      for (let i = 0; i < 150; i++) {
        const from = randomWalkable(map, rand);
        const to = randomWalkable(map, rand);
        const path = findPath(map, from, to);
        if (!path) continue;
        expectClear(map, from, path);
        expect(path.at(-1)).toEqual(to);
      }
    }
  });

  test('무작위 미로에서도 선분이 막힌 칸·모서리를 지나지 않는다', () => {
    const rand = createRng('maze');
    for (let k = 0; k < 20; k++) {
      const rows = Array.from({ length: 30 }, (_, z) =>
        Array.from({ length: 30 }, (_, x) =>
          x === 0 || z === 0 || x === 29 || z === 29 || rand() < 0.3 ? '#' : '.',
        ).join(''),
      );
      const map = gridMap(rows);
      for (let i = 0; i < 20; i++) {
        const from = randomWalkable(map, rand);
        const to = randomWalkable(map, rand);
        const path = findPath(map, from, to);
        if (!path) continue;
        // 모서리 끼임을 잡으려고 더 촘촘히 본다
        const pts = samples(from, path, 0.02);
        expect(pts.filter((p) => !isWalkable(map, p))).toEqual([]);
      }
    }
  });

  test('박승마을 끝에서 끝까지 한 번 계산이 충분히 빠름', () => {
    const cases: [MapDef, Vec2, Vec2][] = [
      [MAPS.parkseung, { x: 1.5, z: 1.5 }, { x: 98.5, z: 38.5 }],
      [MAPS.parkseung, { x: 14.5, z: 2.5 }, { x: 60.5, z: 37.5 }],
      [MAPS.dong101, { x: 1.5, z: 1.5 }, { x: 46.5, z: 62.5 }],
    ];
    for (const [map, from, to] of cases) expect(findPath(map, from, to)).not.toBeNull();
    const runs = 20;
    const start = Date.now();
    for (let i = 0; i < runs; i++) {
      for (const [map, from, to] of cases) findPath(map, from, to);
    }
    expect((Date.now() - start) / (runs * cases.length)).toBeLessThan(20);
  });
});
