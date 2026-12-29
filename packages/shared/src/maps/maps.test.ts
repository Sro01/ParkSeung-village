import { describe, expect, test } from 'vitest';
import {
  COCOA_RADIUS,
  DONG101_PROP_KINDS,
  ENTRANCE_RADIUS,
  FIRE_RADIUS,
  HOUSE_RADIUS,
  MAPS,
  MINIGAME_IDS,
  PARKSEUNG_PROP_KINDS,
  PLAYER_WALK_SPEED,
  PORTAL_RADIUS,
  PROP_FOOTPRINTS,
  PROP_SEATS,
  STATUE_RADIUS,
  VILLAGE_DECORATIONS,
  XMAS_PROP_KINDS,
  cellOf,
  groundHeight,
  isWalkable,
  surfaceAt,
} from '../index';
import type { MapDef, MapId, PropKind, Vec2 } from '../index';
import { propCells, propRect } from './grid';

const PROP_KINDS_BY_MAP: Record<MapId, readonly PropKind[]> = {
  parkseung: PARKSEUNG_PROP_KINDS,
  dong101: DONG101_PROP_KINDS,
  myroom: [],
  xmas: XMAS_PROP_KINDS,
};

const NEIGHBORS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

function cellAt(rows: readonly string[], cx: number, cz: number): string | undefined {
  return rows[cz]?.[cx];
}

// 스폰 칸에서 4방향으로 퍼져 닿는 칸들 ("cx,cz" 집합)
function reachableFrom(map: MapDef, rows: readonly string[], start: Vec2): Set<string> {
  const { cx, cz } = cellOf(map, start);
  const seen = new Set<string>();
  if (cellAt(rows, cx, cz) !== '.') return seen;
  const queue: [number, number][] = [[cx, cz]];
  seen.add(`${cx},${cz}`);
  for (let item = queue.shift(); item; item = queue.shift()) {
    const [x, z] = item;
    for (const [dx, dz] of NEIGHBORS) {
      const key = `${x + dx},${z + dz}`;
      if (cellAt(rows, x + dx, z + dz) === '.' && !seen.has(key)) {
        seen.add(key);
        queue.push([x + dx, z + dz]);
      }
    }
  }
  return seen;
}

function countOpen(rows: readonly string[]): number {
  return rows.reduce((n, r) => n + [...r].filter((c) => c === '.').length, 0);
}

function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function stairsOf(map: MapDef): { from: Vec2; to: Vec2; topY: number } {
  if (map.heightAt === undefined || map.heightAt === 'flat') throw new Error('계단 없음');
  return map.heightAt.stairs;
}

// 계단 축 위에서 아래 끝(0)과 위 끝(1) 사이에 있는 정도
function stairsT(map: MapDef, p: Vec2): number {
  const { from, to } = stairsOf(map);
  const ax = to.x - from.x;
  const az = to.z - from.z;
  return ((p.x - from.x) * ax + (p.z - from.z) * az) / (ax * ax + az * az);
}

function cellCenter(map: MapDef, cx: number, cz: number): Vec2 {
  return { x: (cx + 0.5) * map.cellSize, z: (cz + 0.5) * map.cellSize };
}

describe('좌표 규칙', () => {
  test('cellOf는 원점(북서쪽 모서리)에서 cellSize로 나눈 내림값', () => {
    const map = MAPS.parkseung;
    expect(cellOf(map, { x: 0, z: 0 })).toEqual({ cx: 0, cz: 0 });
    expect(cellOf(map, { x: 3.99, z: 7.01 })).toEqual({ cx: 3, cz: 7 });
    expect(cellOf(map, { x: -0.1, z: 2 })).toEqual({ cx: -1, cz: 2 });
  });
  test('격자 밖은 통행 불가', () => {
    const map = MAPS.parkseung;
    expect(isWalkable(map, { x: -1, z: 5 })).toBe(false);
    expect(isWalkable(map, { x: 5, z: map.depthCells * map.cellSize + 1 })).toBe(false);
    expect(isWalkable(map, { x: Number.NaN, z: 5 })).toBe(false);
  });
});

for (const map of Object.values(MAPS)) {
  describe(map.id, () => {
    test('격자 크기 일관', () => {
      expect(map.blocked).toHaveLength(map.depthCells);
      map.blocked.forEach((r) => expect(r).toHaveLength(map.widthCells));
      map.blocked.forEach((r) => expect(r).toMatch(/^[#.]+$/));
    });

    test('격자 가장자리는 모두 막힘', () => {
      const last = map.depthCells - 1;
      expect(map.blocked[0]).toBe('#'.repeat(map.widthCells));
      expect(map.blocked[last]).toBe('#'.repeat(map.widthCells));
      map.blocked.forEach((r) => {
        expect(r[0]).toBe('#');
        expect(r[map.widthCells - 1]).toBe('#');
      });
    });

    test('스폰·입구·포털·씅질이 자리·숨는 곳은 모두 통행 가능', () => {
      const points = [
        map.spawn,
        ...map.minigameEntrances.map((e) => e.at),
        ...map.portals.map((p) => p.at),
        ...map.houses.map((h) => h.door),
        ...Object.values(map.catSpots),
        ...map.hideSpots,
      ];
      for (const p of points) expect(isWalkable(map, p), JSON.stringify(p)).toBe(true);
    });

    test('모든 통행 칸이 스폰과 연결', () => {
      expect(reachableFrom(map, map.blocked, map.spawn).size).toBe(countOpen(map.blocked));
    });

    test('소품 kind는 그 맵의 kind 목록 안에 있고 회전은 90도 단위', () => {
      const kinds = PROP_KINDS_BY_MAP[map.id];
      for (const prop of map.props) {
        expect(kinds).toContain(prop.kind);
        const quarter = prop.rotY / (Math.PI / 2);
        expect(Math.abs(quarter - Math.round(quarter))).toBeLessThan(1e-9);
      }
    });

    test('통과 불가 소품의 발자국은 격자에서 모두 막힘', () => {
      for (const prop of map.props) {
        if (PROP_FOOTPRINTS[prop.kind].walkable) continue;
        const cells = propCells(map, prop);
        expect(cells.length, prop.kind).toBeGreaterThan(0);
        for (const { cx, cz } of cells) {
          const cell = cellAt(map.blocked, cx, cz);
          // 배경 소품(격자 밖)은 격자 안에 걸친 칸만 따진다
          if (cell !== undefined) expect(cell, `${prop.kind} @ ${cx},${cz}`).toBe('#');
        }
      }
    });

    test('통과 가능 소품은 격자 안에 있고 통행 칸 위에 있다', () => {
      for (const prop of map.props) {
        if (!PROP_FOOTPRINTS[prop.kind].walkable) continue;
        expect(isWalkable(map, prop.at), `${prop.kind} @ ${JSON.stringify(prop.at)}`).toBe(true);
      }
    });

    test('장식 슬롯은 격자 안', () => {
      for (const p of map.decorationSlots) {
        const { cx, cz } = cellOf(map, p);
        expect(cellAt(map.blocked, cx, cz)).toBeDefined();
      }
    });
  });
}

describe('박승마을', () => {
  const map = MAPS.parkseung;

  test('미니게임 입구 3종이 광장 남동쪽에 모임: 모두 x≥82·z≥30, 서로 5m 이상', () => {
    expect(map.minigameEntrances.map((e) => e.minigame).sort()).toEqual([...MINIGAME_IDS].sort());
    const ats = map.minigameEntrances.map((e) => e.at);
    for (const a of ats) {
      expect(a.x).toBeGreaterThanOrEqual(82);
      expect(a.z).toBeGreaterThanOrEqual(30);
    }
    ats.forEach((a, i) =>
      ats.slice(i + 1).forEach((b) => expect(distance(a, b)).toBeGreaterThanOrEqual(5)),
    );
  });

  test('멀티 게임 아치 자리는 광장의 빈 통행 칸이고 버튼 거리가 다른 입구·포털·집과 겹치지 않는다', () => {
    const at = map.cloneGate?.at;
    if (!at) throw new Error('게임 아치 자리가 없다');
    expect(isWalkable(map, at)).toBe(true);
    expect(surfaceAt(map, at)).toBe('plaza');
    const others = [
      ...map.minigameEntrances.map((e) => ({ at: e.at, r: ENTRANCE_RADIUS })),
      ...map.portals.map((p) => ({ at: p.at, r: p.radius ?? PORTAL_RADIUS })),
      ...map.houses.map((h) => ({ at: h.door, r: HOUSE_RADIUS })),
    ];
    for (const o of others)
      expect(distance(at, o.at)).toBeGreaterThanOrEqual(ENTRANCE_RADIUS + o.r);
    for (const o of [...map.decorationSlots, ...Object.values(map.catSpots), ...map.hideSpots])
      expect(distance(at, o), JSON.stringify(o)).toBeGreaterThanOrEqual(4);
  });

  test('네 아치가 5m 간격으로 한 줄이고, 모두 앞뒤로 2.5m까지 폭 3m가 비어 있다', () => {
    const ats = [map.cloneGate!.at, ...map.minigameEntrances.map((e) => e.at)];
    expect(ats.map((a) => a.x)).toEqual([80, 85, 90, 95]);
    expect(new Set(ats.map((a) => a.z)).size).toBe(1);
    for (const { x, z } of ats)
      for (const dx of [-1.4, 0, 1.4])
        for (let dz = -2.5; dz <= 2.5; dz += 0.5)
          expect(isWalkable(map, { x: x + dx, z: z + dz }), `${x + dx},${z + dz}`).toBe(true);
  });

  test('입구 아치 소품이 입구 좌표·순서와 같다', () => {
    const gates = map.props.filter((p) => p.kind === 'minigame_gate');
    expect(gates.map((g) => g.at)).toEqual(map.minigameEntrances.map((e) => e.at));
  });

  test('장식 슬롯은 장식 정의 수와 같은 10개', () => {
    expect(map.decorationSlots).toHaveLength(10);
    expect(map.decorationSlots).toHaveLength(VILLAGE_DECORATIONS.length);
  });

  test('씅질이 자리 8곳 이상, 도로 서쪽 절반(x<40)에 2곳 이상(gate, plaza, signBugeo 포함)', () => {
    const keys = Object.keys(map.catSpots);
    expect(keys.length).toBeGreaterThanOrEqual(8);
    expect(keys).toEqual(expect.arrayContaining(['gate', 'plaza', 'signBugeo']));
    expect(Object.values(map.catSpots).filter((p) => p.x < 40).length).toBeGreaterThanOrEqual(2);
  });

  test('숨는 곳 18곳 이상, 서로 8m 이상 떨어짐', () => {
    expect(map.hideSpots.length).toBeGreaterThanOrEqual(18);
    map.hideSpots.forEach((a, i) =>
      map.hideSpots.slice(i + 1).forEach((b) => expect(distance(a, b)).toBeGreaterThanOrEqual(8)),
    );
  });

  test('숨는 곳은 입구 진입로(입구에서 4m)와 포털(2m)을 비운다', () => {
    for (const s of map.hideSpots) {
      for (const e of map.minigameEntrances) {
        expect(distance(s, e.at), JSON.stringify(s)).toBeGreaterThanOrEqual(4);
      }
      for (const p of map.portals) {
        expect(distance(s, p.at), JSON.stringify(s)).toBeGreaterThanOrEqual(2);
      }
    }
  });

  test('석상 소품이 석상 자리에 하나 있고, 반경 안에 설 수 있는 칸이 있다', () => {
    const statue = map.statue;
    expect(statue).not.toBeNull();
    if (!statue) return;
    const props = map.props.filter((p) => p.kind === 'seungjil_statue');
    expect(props.map((p) => p.at)).toEqual([statue]);
    // 남쪽(앞)으로 2m. 모든 통행 칸은 스폰과 이어져 있다
    const front = { x: statue.x, z: statue.z + 2 };
    expect(isWalkable(map, front)).toBe(true);
    expect(distance(front, statue)).toBeLessThanOrEqual(STATUE_RADIUS);
  });

  test('석상은 장식 슬롯·씅질이 자리·숨는 곳과 3m 이상, 행동 반경이 입구·포털과 겹치지 않는다', () => {
    const statue = map.statue;
    expect(statue).not.toBeNull();
    if (!statue) return;
    for (const o of [...map.decorationSlots, ...Object.values(map.catSpots), ...map.hideSpots]) {
      expect(distance(o, statue), JSON.stringify(o)).toBeGreaterThanOrEqual(3);
    }
    for (const o of [...map.minigameEntrances, ...map.portals]) {
      expect(distance(o.at, statue)).toBeGreaterThan(STATUE_RADIUS * 2);
    }
  });

  test('이벤트 포털은 장식 슬롯·씅질이 자리·숨는 곳·소품과 떨어진 빈 길이다', () => {
    const portal = map.portals.find((p) => p.event)!;
    for (const o of [...map.decorationSlots, ...Object.values(map.catSpots), ...map.hideSpots])
      expect(distance(o, portal.at), JSON.stringify(o)).toBeGreaterThanOrEqual(3);
    for (const prop of map.props) {
      const { min, max } = propRect(prop);
      const dx = Math.max(min.x - portal.at.x, 0, portal.at.x - max.x);
      const dz = Math.max(min.z - portal.at.z, 0, portal.at.z - max.z);
      expect(Math.hypot(dx, dz), prop.kind).toBeGreaterThanOrEqual(1);
    }
  });

  // 집 번호는 DB에 저장된다. 이 목록이 바뀌면 이미 분양한 집의 주인이 뒤바뀐다
  test('집 번호 순서 고정: 북쪽 줄 서→동 0~5, 남쪽 줄 서→동 6~11', () => {
    const xs = [14.5, 25.5, 36.5, 47.5, 58.5, 69.5];
    expect(map.houses.map((h) => h.door)).toEqual([
      ...xs.map((x) => ({ x, z: 12 })),
      ...xs.map((x) => ({ x, z: 28 })),
    ]);
  });

  test('집 소품마다 하나씩이고 문패는 처마 아래 앞벽에, 방향은 집과 같다', () => {
    const props = map.props.filter((p) => p.kind.startsWith('house_'));
    expect(map.houses).toHaveLength(props.length);
    map.houses.forEach(({ sign, rotY }, i) => {
      const prop = props[i];
      if (!prop) throw new Error('집 소품이 없다');
      expect(rotY).toBe(prop.rotY);
      expect(sign.x).toBeCloseTo(prop.at.x);
      const { min, max } = propRect(prop);
      expect(rotY === 0 ? sign.z - max.z : min.z - sign.z).toBeCloseTo(-0.22);
    });
  });

  test('모든 집의 문 앞은 스폰에서 걸어갈 수 있다', () => {
    const reachable = reachableFrom(map, map.blocked, map.spawn);
    for (const { door } of map.houses) {
      const { cx, cz } = cellOf(map, door);
      expect(reachable.has(`${cx},${cz}`), JSON.stringify(door)).toBe(true);
    }
  });

  test('문 정면(좌우 1.25m)에는 도로까지 소품이 없고, 나무 잎도 걸치지 않는다', () => {
    const CANOPY = 1.25;
    for (const { door, rotY } of map.houses) {
      const [near, far] = rotY === 0 ? [door.z, 17] : [23, door.z];
      for (const prop of map.props) {
        const { min, max } = propRect(prop);
        if (max.z <= near || min.z >= far) continue;
        const half = prop.kind === 'tree' ? CANOPY : (max.x - min.x) / 2;
        expect(
          Math.abs(prop.at.x - door.x) - half,
          `${prop.kind} ${JSON.stringify(prop.at)}`,
        ).toBeGreaterThanOrEqual(1.25);
      }
    }
  });

  test('가로등 점등 장식은 가로등 자리에 있다', () => {
    const lamps = map.props.filter((p) => p.kind === 'lamp').map((p) => p.at);
    expect(lamps).toContainEqual(map.decorationSlots[1]);
  });

  test('집 버튼 범위는 입구·포털·석상 범위와도, 집끼리도 겹치지 않는다', () => {
    const others = [
      ...map.minigameEntrances.map((e) => ({ at: e.at, r: ENTRANCE_RADIUS })),
      ...map.portals.map((p) => ({ at: p.at, r: p.radius ?? PORTAL_RADIUS })),
      ...(map.statue ? [{ at: map.statue, r: STATUE_RADIUS }] : []),
    ];
    map.houses.forEach(({ door }, i) => {
      for (const { at, r } of others) expect(distance(door, at)).toBeGreaterThan(HOUSE_RADIUS + r);
      for (const other of map.houses.slice(i + 1)) {
        expect(distance(door, other.door)).toBeGreaterThan(HOUSE_RADIUS * 2);
      }
    });
  });

  test('끝에서 끝까지 걷기 속도로 60초 이내', () => {
    const w = map.widthCells * map.cellSize;
    const d = map.depthCells * map.cellSize;
    expect(Math.hypot(w, d)).toBeLessThanOrEqual(PLAYER_WALK_SPEED * 60);
  });

  test('101동 포털이 있고 평지, 입구 아치 바깥(x<6)이며 스폰에서 6m 이상', () => {
    const portal = map.portals.find((p) => p.to === 'dong101');
    expect(portal).toBeDefined();
    if (!portal) return;
    expect(portal.at.x).toBeLessThan(6);
    expect(distance(portal.at, map.spawn)).toBeGreaterThanOrEqual(6);
    expect(groundHeight(map, portal.at)).toBe(0);
    expect(groundHeight(map, map.spawn)).toBe(0);
    expect(groundHeight(map, map.catSpots.plaza ?? map.spawn)).toBe(0);
  });

  test('이벤트 포털은 하나뿐이고 광장에 있으며, 버튼 거리가 입구·석상·다른 포털과 겹치지 않는다', () => {
    const [portal, ...rest] = map.portals.filter((p) => p.event);
    expect(rest).toEqual([]);
    expect(portal?.to).toBe('xmas');
    if (!portal) return;
    expect(portal.at.x).toBeGreaterThan(78);
    const others = [
      ...map.minigameEntrances.map((e) => ({ at: e.at, r: ENTRANCE_RADIUS })),
      ...map.portals.filter((p) => p !== portal).map((p) => ({ at: p.at, r: PORTAL_RADIUS })),
      ...(map.statue ? [{ at: map.statue, r: STATUE_RADIUS }] : []),
    ];
    for (const { at, r } of others)
      expect(distance(portal.at, at), JSON.stringify(at)).toBeGreaterThan(PORTAL_RADIUS + r);
  });

  test('장식 슬롯·씅질이 자리는 입구 진입로(입구에서 4m)와 포털(2m)을 비운다', () => {
    const others = [...map.decorationSlots, ...Object.values(map.catSpots)];
    for (const o of others) {
      for (const e of map.minigameEntrances) {
        expect(distance(o, e.at), JSON.stringify(o)).toBeGreaterThanOrEqual(4);
      }
      for (const p of map.portals) {
        expect(distance(o, p.at), JSON.stringify(o)).toBeGreaterThanOrEqual(2);
      }
    }
  });

  test('101동 표지는 포털 가까이(5m 안) 인도 위에 있다', () => {
    const sign = map.props.find((p) => p.kind === 'sign_dong101');
    const portal = map.portals.find((p) => p.to === 'dong101');
    expect(sign).toBeDefined();
    expect(portal).toBeDefined();
    if (!sign || !portal) return;
    expect(distance(sign.at, portal.at)).toBeLessThanOrEqual(5);
    const inside = (kind: string) =>
      map.surfaces.some(
        (s) =>
          s.kind === kind &&
          s.min.x <= sign.at.x &&
          sign.at.x <= s.max.x &&
          s.min.z <= sign.at.z &&
          sign.at.z <= s.max.z,
      );
    expect(inside('sidewalk')).toBe(true);
    expect(inside('road')).toBe(false);
  });

  test('전광판·북어 간판·입구 아치가 있다', () => {
    const kinds = map.props.map((p) => p.kind);
    expect(kinds).toEqual(expect.arrayContaining(['billboard', 'sign_bugeo', 'gate_arch']));
  });
});

describe('101동 앞마당', () => {
  const map = MAPS.dong101;
  const { topY } = stairsOf(map);

  test('씅질이 자리에 정자·모래터·로비·놀이터', () => {
    expect(Object.keys(map.catSpots)).toEqual(
      expect.arrayContaining(['pavilion', 'sandbox', 'lobby', 'playground']),
    );
  });

  test('북어를 주는 석상은 없음(로비 석상은 장식)', () => {
    expect(map.statue).toBeNull();
  });

  test('미니게임 입구 없음, 박승마을 포털 있음', () => {
    expect(map.minigameEntrances).toEqual([]);
    expect(map.portals.map((p) => p.to)).toEqual(['parkseung']);
  });

  test('마이룸 문은 박승마을로 나간다', () => {
    expect(MAPS.myroom.portals.map((p) => p.to)).toEqual(['parkseung']);
  });

  test('groundHeight: 평지 0, 윗단 topY, 계단 중간은 그 사이', () => {
    const { from, to } = stairsOf(map);
    expect(topY).toBeGreaterThan(0);
    expect(groundHeight(map, map.spawn)).toBe(0);
    expect(groundHeight(map, map.catSpots.playground ?? map.spawn)).toBe(0);
    expect(groundHeight(map, map.catSpots.pavilion ?? map.spawn)).toBe(topY);
    expect(groundHeight(map, map.catSpots.sandbox ?? map.spawn)).toBe(topY);
    expect(groundHeight(map, from)).toBe(0);
    expect(groundHeight(map, to)).toBe(topY);
    const mid = groundHeight(map, { x: (from.x + to.x) / 2, z: (from.z + to.z) / 2 });
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(topY);
    expect(mid).toBeCloseTo(topY / 2);
  });

  test('계단은 놀이터 왼쪽으로 치우침', () => {
    const { from } = stairsOf(map);
    expect(from.x).toBeLessThan((map.widthCells * map.cellSize) / 2);
  });

  test('윗단과 놀이터 사이 띠에서 통행 칸은 계단 발자국뿐', () => {
    const stairs = map.props.find((p) => p.kind === 'stairs');
    expect(stairs).toBeDefined();
    if (!stairs) return;
    const stairCells = new Set(propCells(map, stairs).map(({ cx, cz }) => `${cx},${cz}`));
    let bandOpen = 0;
    map.blocked.forEach((row, cz) =>
      [...row].forEach((c, cx) => {
        const t = stairsT(map, cellCenter(map, cx, cz));
        if (c === '.' && t > 0 && t < 1) {
          bandOpen += 1;
          expect(stairCells.has(`${cx},${cz}`), `${cx},${cz}`).toBe(true);
        }
      }),
    );
    expect(bandOpen).toBeGreaterThan(0);
  });

  test('계단 하나로만 윗단에 연결: 계단 칸을 막으면 정자에 못 감', () => {
    const pavilion = map.catSpots.pavilion;
    expect(pavilion).toBeDefined();
    if (!pavilion) return;
    const { cx, cz } = cellOf(map, pavilion);
    expect(reachableFrom(map, map.blocked, map.spawn).has(`${cx},${cz}`)).toBe(true);
    const cut = map.blocked.map((row, z) =>
      [...row]
        .map((c, x) => {
          const t = stairsT(map, cellCenter(map, x, z));
          return t > 0 && t < 1 ? '#' : c;
        })
        .join(''),
    );
    expect(reachableFrom(map, cut, map.spawn).has(`${cx},${cz}`)).toBe(false);
  });

  test('윗단 소품(정자·모래터)은 윗단에, 놀이기구는 평지에', () => {
    const heightOf = (kind: PropKind): number[] =>
      map.props.filter((p) => p.kind === kind).map((p) => groundHeight(map, p.at));
    for (const kind of ['pavilion', 'sandbox'] as const) {
      expect(heightOf(kind).length).toBeGreaterThan(0);
      heightOf(kind).forEach((h) => expect(h).toBe(topY));
    }
    for (const kind of ['swing', 'seesaw', 'spring_rider', 'slide_tower', 'statue'] as const) {
      expect(heightOf(kind).length).toBeGreaterThan(0);
      heightOf(kind).forEach((h) => expect(h).toBe(0));
    }
  });

  test('구조도 순서: 윗단 → 놀이터 → 로비 → 도로(남쪽으로 갈수록 z 증가)', () => {
    const z = (key: string): number => map.catSpots[key]?.z ?? Number.NaN;
    expect(z('pavilion')).toBeLessThan(z('playground'));
    expect(z('playground')).toBeLessThan(z('lobby'));
    expect(z('lobby')).toBeLessThan(map.spawn.z + 1);
    const pav = map.catSpots.pavilion;
    const sand = map.catSpots.sandbox;
    expect(pav && sand && pav.x < sand.x).toBe(true);
  });
});

describe('크리스마스 마을', () => {
  const map = MAPS.xmas;
  const { treats } = map;
  if (!treats) throw new Error('간식 자리가 없다');

  test('모닥불·핫초코·포털의 버튼 거리가 서로 겹치지 않고, 스폰은 어디에도 들지 않는다', () => {
    const spots = [
      { at: treats.fire, r: FIRE_RADIUS },
      { at: treats.cocoa, r: COCOA_RADIUS },
      ...map.portals.map((p) => ({ at: p.at, r: p.radius ?? PORTAL_RADIUS })),
    ];
    spots.forEach(({ at, r }, i) => {
      expect(distance(at, map.spawn)).toBeGreaterThan(r);
      for (const o of spots.slice(i + 1)) expect(distance(at, o.at)).toBeGreaterThan(r + o.r);
    });
    expect(isWalkable(map, treats.cocoa)).toBe(true);
  });

  test('트리·전구 아치·스폰·포털 아치가 북에서 남으로 한 줄이고, 포털 아치는 스폰을 본다', () => {
    const [tree] = map.props.filter((p) => p.kind === 'xmas_tree');
    const [gate] = map.props.filter((p) => p.kind === 'xmas_arch');
    const portal = map.portals[0];
    if (!tree || !gate || !portal) throw new Error('트리·포털 아치가 없다');
    const arch = map.props.find((p) => p.kind === 'light_arch' && p.at.x === tree.at.x);
    if (!arch) throw new Error('길 위의 전구 아치가 없다');
    const line = [tree.at, arch.at, map.spawn, gate.at];
    expect(new Set(line.map((p) => p.x)).size).toBe(1);
    expect(line.map((p) => p.z)).toEqual(line.map((p) => p.z).sort((a, b) => a - b));
    expect(portal.at).toEqual(gate.at);
    expect(Math.cos(gate.rotY)).toBeCloseTo(-1);
    // 최대 줌(10m)의 카메라와 스폰이 흩어지는 2m를 더해도 아치 앞이다
    expect(gate.at.z - map.spawn.z).toBeGreaterThan(12.5);
  });

  test('얼음 위에는 막힌 칸이 없다', () => {
    let ice = 0;
    map.blocked.forEach((row, cz) =>
      [...row].forEach((c, cx) => {
        // 얼음 가장자리가 칸 중간을 지나기도 해 칸의 네 귀를 모두 본다
        const corners = [0.01, 0.99].flatMap((x) =>
          [0.01, 0.99].map((z) => ({ x: cx + x, z: cz + z })),
        );
        if (!corners.some((p) => surfaceAt(map, p) === 'ice')) return;
        ice++;
        expect(c, `${cx},${cz}`).toBe('.');
      }),
    );
    expect(ice).toBeGreaterThan(190);
  });

  test('불을 둘러싼 의자 8자리 이상이 모두 굽는 거리 안이고 불을 본다', () => {
    const seats = map.props
      .filter((p) => p.kind === 'log_seat' || p.kind === 'stump_seat')
      .flatMap((p) =>
        (PROP_SEATS[p.kind] ?? []).map((s) => ({
          x: p.at.x + Math.cos(p.rotY) * s.x + Math.sin(p.rotY) * s.z,
          z: p.at.z - Math.sin(p.rotY) * s.x + Math.cos(p.rotY) * s.z,
          rotY: p.rotY,
        })),
      );
    expect(seats.length).toBeGreaterThanOrEqual(8);
    for (const s of seats) {
      expect(distance(s, treats.fire)).toBeLessThan(FIRE_RADIUS);
      const toFire = { x: treats.fire.x - s.x, z: treats.fire.z - s.z };
      expect(Math.sin(s.rotY) * toFire.x + Math.cos(s.rotY) * toFire.z).toBeGreaterThan(0);
    }
    expect(map.snow?.warm).toContainEqual(expect.objectContaining({ at: treats.fire }));
  });

  test('눈사람 마당 가운데 12×10m 넘게 비어 있다', () => {
    for (let z = 7; z < 17; z++)
      expect(map.blocked[z]?.slice(5, 17), `z=${z}`).toBe('.'.repeat(12));
  });

  test('눈싸움터의 벽은 모닥불의 따뜻한 자리 밖에 있고 낮은 벽과 높은 벽이 섞여 있다', () => {
    const walls = map.props.filter((p) => p.kind.startsWith('snow_wall_'));
    expect(new Set(walls.map((w) => w.kind)).size).toBe(2);
    for (const wall of walls)
      for (const { at, radius } of map.snow?.warm ?? [])
        expect(distance(wall.at, at)).toBeGreaterThan(radius + 3);
  });

  test('씅질이 자리 6곳 이상, 포털에서 2m 이상', () => {
    const spots = Object.values(map.catSpots);
    expect(spots.length).toBeGreaterThanOrEqual(6);
    for (const s of spots)
      for (const p of map.portals) expect(distance(s, p.at)).toBeGreaterThanOrEqual(2);
  });
});
