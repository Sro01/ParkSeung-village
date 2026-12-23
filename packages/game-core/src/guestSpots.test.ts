import {
  FURNITURE,
  isWalkable,
  type FurnitureDef,
  type FurnitureRot,
  type PlacedFurniture,
} from '@psv/shared';
import { describe, expect, test } from 'vitest';
import { guestSpotByKey, guestSpots } from './guestSpots';
import { createHomeMaps, sanitizeLayout } from './home';
import { findPath } from './pathfinding';
import { createRng } from './rng';
import { homeSeats } from './seats';

const at = (id: string, x: number, z: number, rot: FurnitureRot = 0): PlacedFurniture => ({
  id,
  x,
  z,
  rot,
});
const ROTS = [0, 1, 2, 3] as const;
const none = new Set<string>();
const keys = (layout: readonly PlacedFurniture[], seated: readonly string[] = []) =>
  guestSpots(layout, new Set(seated)).map((s) => s.key);
const only = (item: PlacedFurniture) => {
  const [spot] = guestSpots([item], none);
  if (!spot) throw new Error(`${item.id} 자리가 없다`);
  return spot;
};
/** 바라보는 쪽으로 벽까지의 거리(m) */
const toWall = ({ at: p, ry }: { at: { x: number; z: number }; ry: number }) => {
  let d = 0;
  const inside = () => {
    const x = p.x + Math.sin(ry) * d;
    const z = p.z + Math.cos(ry) * d;
    return x > 1 && x < 11 && z > 1 && z < 9;
  };
  while (inside()) d += 0.05;
  return d;
};
const turned = (ry: number, to: number) => Math.cos(ry - to);

describe('rest', () => {
  test('침대 자리는 베개 쪽 둘과 발치다', () => {
    expect(guestSpots([at('furn_bed', 1, 1)], none)).toMatchObject([
      { key: 'furn_bed:0', owner: 'furn_bed', at: { x: 1.5, z: 2.5 } },
      { key: 'furn_bed:1', owner: 'furn_bed', at: { x: 2.5, z: 2.5 } },
      { key: 'furn_bed:2', owner: 'furn_bed', at: { x: 2, z: 3.55 } },
    ]);
  });

  test.each(ROTS)('소파(회전 %i): 방 가운데에서는 앞면을 본다', (rot) => {
    const spots = guestSpots([at('furn_sofa', 5, 4, rot)], none);
    expect(spots).toHaveLength(3);
    for (const s of spots) {
      expect(turned(s.ry, (rot * Math.PI) / 2)).toBeCloseTo(1);
      expect(s).toMatchObject({ act: 'rest', beside: false, place: { ...s.at, y: 0.45 } });
    }
  });

  test('올라앉는 가구를 네 벽에 어느 방향으로 붙여도 머리가 벽을 향하지 않는다', () => {
    for (const def of FURNITURE as readonly FurnitureDef[]) {
      if (def.perch === null) continue;
      for (const rot of ROTS) {
        const w = rot % 2 ? def.d : def.w;
        const d = rot % 2 ? def.w : def.d;
        for (const [x, z] of [
          [1, 1],
          [11 - w, 1],
          [1, 9 - d],
          [11 - w, 9 - d],
          [1, 3],
          [11 - w, 3],
          [2, 9 - d - 1],
          [11 - w - 1, 2],
        ] as const)
          for (const s of guestSpots([at(def.id, x, z, rot)], none))
            expect(toWall(s), `${s.key} ${x},${z} 회전 ${rot}`).toBeGreaterThan(2);
      }
    }
  });
});

describe('inside', () => {
  test.each(ROTS)('숨숨집(회전 %i): 앞 칸에 서고 집 안에서 입구를 본다', (rot) => {
    const s = only(at('furn_cat_house', 5, 4, rot));
    const front = { x: Math.round(Math.sin(s.ry)), z: Math.round(Math.cos(s.ry)) };
    expect(turned(s.ry, (rot * Math.PI) / 2)).toBeCloseTo(1);
    expect(s.act).toBe('inside');
    expect(s.place).toMatchObject({ x: 5.5, z: 4.5 });
    expect(s.at.x).toBeCloseTo(5.5 + front.x);
    expect(s.at.z).toBeCloseTo(4.5 + front.z);
  });

  test('입구가 벽이나 가구(올라앉는 것도)에 막히면 자리가 없고, 러그는 막지 않는다', () => {
    const house = at('furn_cat_house', 5, 4);
    expect(keys([at('furn_cat_house', 1, 4, 3)])).toEqual([]);
    expect(keys([house, at('furn_plant', 5, 5)])).toEqual([]);
    expect(keys([house, at('furn_cushion', 5, 5)])).toEqual(['furn_cushion:0']);
    expect(keys([house, at('furn_rug_round', 4, 5)])).toEqual(['furn_cat_house:0']);
  });
});

describe('scratch', () => {
  test.each(ROTS)('스크래처(회전 %i): 옆 칸에서 기둥을 보고 가까이 붙는다', (rot) => {
    const s = only(at('furn_scratcher', 5, 4, rot));
    expect(s.act).toBe('scratch');
    expect(Math.hypot(s.at.x - 5.5, s.at.z - 4.5)).toBeCloseTo(1);
    expect(turned(s.ry, Math.atan2(5.5 - s.at.x, 4.5 - s.at.z))).toBeCloseTo(1);
    const gap = Math.hypot(s.place.x - 5.5, s.place.z - 4.5);
    expect(gap).toBeGreaterThan(0.3);
    expect(gap).toBeLessThan(0.8);
  });

  test('방 모서리에서도 하나 남은 빈 옆 칸을 쓰고, 다 막히면 없다', () => {
    const corner = at('furn_scratcher', 1, 1);
    const plant = at('furn_plant', 1, 2);
    const [s] = guestSpots([corner, plant], none);
    expect(s?.at).toEqual({ x: expect.closeTo(2.5, 5), z: expect.closeTo(1.5, 5) });
    expect(keys([corner, plant, at('furn_lamp', 2, 1)])).toEqual([]);
  });
});

describe('사람이 앉은 가구', () => {
  test('침대 한쪽에 누우면 다른 쪽이 곁자리이고 발치도 남는다', () => {
    const spots = guestSpots([at('furn_bed', 1, 1)], new Set(['furn_bed:1']));
    expect(spots.map((s) => [s.key, s.beside])).toEqual([
      ['furn_bed:0', true],
      ['furn_bed:2', false],
    ]);
    expect(keys([at('furn_bed', 1, 1)], ['furn_bed:0', 'furn_bed:1'])).toEqual(['furn_bed:2']);
  });

  test('소파는 바로 옆자리만 곁자리다', () => {
    const beside = (seat: string) =>
      guestSpots([at('furn_sofa', 5, 4)], new Set([seat])).map((s) => [s.key, s.beside]);
    expect(beside('furn_sofa:0')).toEqual([
      ['furn_sofa:1', true],
      ['furn_sofa:2', false],
    ]);
    expect(beside('furn_sofa:1')).toEqual([
      ['furn_sofa:0', true],
      ['furn_sofa:2', true],
    ]);
  });

  test('한 자리 가구는 자리가 없어지고 씅질이가 지나다니지도 않는다', () => {
    const chair = at('furn_chair', 5, 4);
    const seated = new Set(['furn_chair:0']);
    expect(guestSpots([chair], seated)).toEqual([]);
    const maps = createHomeMaps([chair]);
    expect(isWalkable(maps.cat, { x: 5.5, z: 4.5 })).toBe(true);
    maps.setLayout([chair], seated);
    expect(isWalkable(maps.cat, { x: 5.5, z: 4.5 })).toBe(false);
  });
});

test('어떤 배치·앉은 사람에서도 at은 문 앞에서 갈 수 있고, key로 찾은 자리가 같다', () => {
  const rand = createRng('guest-spots');
  const pick = (n: number) => Math.floor(rand() * n);
  let seen = 0;
  for (let i = 0; i < 300; i++) {
    const layout = sanitizeLayout(
      FURNITURE.map((f) => at(f.id, 1 + pick(10), 1 + pick(8), pick(4) as FurnitureRot)),
    );
    const occupied = new Set(
      homeSeats(layout)
        .filter(() => rand() < 0.4)
        .map((s) => s.key),
    );
    const maps = createHomeMaps();
    maps.setLayout(layout, occupied);
    for (const s of guestSpots(layout, occupied)) {
      seen++;
      expect(findPath(maps.cat, maps.cat.spawn, s.at)).not.toBeNull();
      expect(guestSpotByKey(layout, s.key)).toEqual({ ...s, beside: false });
      expect(occupied.has(s.key)).toBe(false);
    }
  }
  expect(seen).toBeGreaterThan(300);
  expect(guestSpotByKey([], 'furn_bed:0')).toBeNull();
});
