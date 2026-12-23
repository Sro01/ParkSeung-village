import { isWalkable, MAPS, type PlacedFurniture, type Vec2 } from '@psv/shared';
import { describe, expect, test } from 'vitest';
import { createHomeMaps } from './home';
import { findPath } from './pathfinding';
import {
  homeSeats,
  mapSeats,
  nearSeats,
  seatByKey,
  seatsBlockedByCat,
  standSpot,
  SEAT_REACH_M,
  seatDistance,
} from './seats';

const none = new Set<string>();
const sofa: PlacedFurniture = { id: 'furn_sofa', x: 4, z: 4, rot: 1 };
const bed: PlacedFurniture = { id: 'furn_bed', x: 1, z: 1, rot: 0 };

describe('마이룸 자리', () => {
  test('돌린 가구의 자리는 차지한 칸 안에 있고 앞면을 본다', () => {
    for (const i of [0, 1, 2]) {
      const s = seatByKey(homeSeats([sofa]), `furn_sofa:${i}`);
      expect(s).toMatchObject({ owner: 'furn_sofa', pose: 'sit', y: 0.45 });
      expect(s?.x).toBeCloseTo(4.5);
      expect(s?.z).toBeGreaterThan(4);
      expect(s?.z).toBeLessThan(7);
      expect(s?.ry).toBeCloseTo(Math.PI / 2);
    }
    expect(seatByKey(homeSeats([sofa]), 'furn_sofa:3')).toBeNull();
    expect(seatByKey([], 'furn_sofa:0')).toBeNull();
  });

  test('물건마다 가장 가까운 빈자리 하나씩 거리순으로 준다', () => {
    const chair: PlacedFurniture = { id: 'furn_chair', x: 6, z: 6, rot: 0 };
    const seats = homeSeats([sofa, chair]);
    const near = (x: number, z: number, taken = none) =>
      nearSeats(seats, { x, z }, taken).map((s) => s.key);
    expect(near(5.4, 6.4)).toEqual(['furn_sofa:0', 'furn_chair:0']);
    expect(near(5.8, 6.4)).toEqual(['furn_chair:0', 'furn_sofa:0']);
    expect(near(5.4, 6.4, new Set(['furn_sofa:0', 'furn_chair:0']))).toEqual(['furn_sofa:1']);
    expect(near(9, 2)).toEqual([]);
  });

  test('물건 가장자리에서 재어, 한쪽을 못 쓰면 발치·모서리·반대쪽에서도 남은 자리를 준다', () => {
    const seats = homeSeats([bed]);
    for (const [x, z] of [
      [2, 4.3],
      [3.4, 4.4],
      [3.3, 1.3],
      [3.3, 2.5],
    ] as const)
      for (const i of [0, 1])
        expect(
          nearSeats(seats, { x, z }, new Set([`furn_bed:${1 - i}`])).map((s) => s.key),
          `${x},${z}`,
        ).toEqual([`furn_bed:${i}`]);
    const [seat] = seats;
    if (!seat) throw new Error('자리가 없다');
    expect(seatDistance(seat, { x: 2, z: 3 })).toBe(0);
    expect(seatDistance(seat, { x: 4.2, z: 2 })).toBeCloseTo(SEAT_REACH_M);
    expect(nearSeats(seats, { x: 4.3, z: 2 }, none)).toEqual([]);
  });

  test('다른 가구 너머의 자리에는 닿지 않는다', () => {
    // 책장(z 3~4) 뒤에 선 주민은 몸 반지름(0.25m)만큼 떨어져 있다
    const seats = homeSeats([
      { id: 'furn_chair', x: 5, z: 2, rot: 0 },
      { id: 'furn_bookshelf', x: 5, z: 3, rot: 0 },
    ]);
    expect(nearSeats(seats, { x: 5.5, z: 4.25 }, none)).toEqual([]);
  });

  test('씅질이는 겹치는 자리만 막고, 바닥에 있으면 아무 자리도 막지 않는다', () => {
    const cushion: PlacedFurniture = { id: 'furn_cushion', x: 6, z: 2, rot: 0 };
    const layout = [bed, sofa, cushion];
    expect([...seatsBlockedByCat(layout, { x: 1.5, z: 2.5 })]).toEqual(['furn_bed:0']);
    expect([...seatsBlockedByCat(layout, { x: 2, z: 3.55 })]).toEqual([]);
    expect([...seatsBlockedByCat(layout, { x: 4.5, z: 5.5 })]).toEqual(['furn_sofa:1']);
    expect([...seatsBlockedByCat(layout, { x: 6.5, z: 2.5 })]).toEqual(['furn_cushion:0']);
    expect([...seatsBlockedByCat(layout, { x: 6.5, z: 3.05 })]).toEqual([]);
  });
});

describe('일어나 설 곳', () => {
  const at = (id: string, x: number, z: number, rot: PlacedFurniture['rot'] = 0) => ({
    id,
    x,
    z,
    rot,
  });
  const stand = (layout: readonly PlacedFurniture[], key: string, from: Vec2) => {
    const seat = seatByKey(homeSeats(layout), key);
    if (!seat) throw new Error('자리가 없다');
    return standSpot(createHomeMaps(layout).walk, seat, from);
  };

  test('서 있던 곳에서 가장 가까운, 자리 곁의 빈 칸이다', () => {
    const table = at('furn_low_table', 3, 2);
    expect(stand([bed, table], 'furn_bed:1', { x: 3.4, z: 2.5 })).toEqual({ x: 3.5, z: 1.5 });
    expect(stand([bed, table], 'furn_bed:1', { x: 3.4, z: 2.8 })).toEqual({ x: 3.5, z: 3.5 });
  });

  test('문까지 길이 없는 칸은 고르지 않고, 자리 둘레가 모두 막히면 null', () => {
    const chair = at('furn_chair', 1, 1);
    // 의자 앞 (1, 2)는 비었지만 갇힌 칸이다
    const boxed = [chair, at('furn_plant', 1, 3), at('furn_lamp', 2, 2), at('furn_tv', 2, 1)];
    expect(stand(boxed, 'furn_chair:0', { x: 1.5, z: 2.5 })).toBeNull();
    expect(stand([chair], 'furn_chair:0', { x: 1.5, z: 2.5 })).toEqual({ x: 1.5, z: 2.5 });
  });
});

describe('맵의 벤치·그네', () => {
  test('벤치는 박승마을 4개·101동 7개, 그네는 101동에 2석', () => {
    const count = (id: 'parkseung' | 'dong101', pose: string) =>
      mapSeats(MAPS[id]).filter((s) => s.pose === pose).length;
    expect([count('parkseung', 'sit'), count('parkseung', 'swing')]).toEqual([8, 0]);
    expect([count('dong101', 'sit'), count('dong101', 'swing')]).toEqual([14, 2]);
    expect(mapSeats(MAPS.myroom)).toEqual([]);
  });

  test('소품의 회전과 땅 높이를 따른다', () => {
    const seats = mapSeats(MAPS.dong101);
    const at = (x: number, z: number) => {
      const i = MAPS.dong101.props.findIndex((p) => p.at.x === x && p.at.z === z);
      return seats.filter((s) => s.owner === `prop:${i}`);
    };
    // 동쪽을 보는 벤치: 자리는 남북으로 나란하고 등받이에서 앞(+x)으로 나온다
    const east = at(21.5, 41);
    expect(east.map((s) => s.ry)).toEqual([Math.PI / 2, Math.PI / 2]);
    for (const s of east) expect(s.x).toBeCloseTo(21.55);
    expect(east.map((s) => s.z).sort()).toEqual([expect.closeTo(40.5, 5), expect.closeTo(41.5, 5)]);
    // 윗단의 벤치
    for (const s of at(17, 9.5)) expect(s.y).toBeCloseTo(2.4 + 0.48);
    expect(at(9, 23).map((s) => [s.x, s.z])).toEqual([
      [8.1, 23],
      [9.9, 23],
    ]);
  });

  test.each(['parkseung', 'dong101'] as const)(
    '%s: 모든 자리에 걸어가 앉을 수 있고, 돌아가야 닿는 곳에서는 뜨지 않는다',
    (id) => {
      const map = MAPS[id];
      const seats = mapSeats(map);
      const usable = new Set<string>();
      for (let cz = 0; cz < map.depthCells; cz++)
        for (let cx = 0; cx < map.widthCells; cx++) {
          const at = { x: cx + 0.5, z: cz + 0.5 };
          if (!isWalkable(map, at)) continue;
          const near = nearSeats(seats, at, none);
          if (near.length === 0 || !findPath(map, map.spawn, at)) continue;
          for (const s of near) {
            usable.add(s.key);
            expect(Math.hypot(s.x - at.x, s.z - at.z)).toBeLessThan(4);
            // 자리 바로 앞(물건 발자국 밖)까지 막힌 것을 돌아가지 않고 간다
            const front = [1, 1.6]
              .map((d) => ({ x: s.x + Math.sin(s.ry) * d, z: s.z + Math.cos(s.ry) * d }))
              .find((p) => isWalkable(map, p));
            const path = front && findPath(map, at, front);
            if (!path) throw new Error(`${s.key} 앞에 갈 수 없다`);
            let length = 0;
            let from = at;
            for (const p of path) {
              length += Math.hypot(p.x - from.x, p.z - from.z);
              from = p;
            }
            // 가장 먼 길은 그네(4×2m) 뒤에서 앞으로 도는 것
            expect(length, `${s.key} ← ${at.x},${at.z}`).toBeLessThan(s.pose === 'swing' ? 8 : 6);
          }
        }
      expect([...usable].sort()).toEqual(seats.map((s) => s.key).sort());
    },
  );
});
