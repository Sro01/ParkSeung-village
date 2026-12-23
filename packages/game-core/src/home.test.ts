import {
  createProgress,
  DEFAULT_HOME_STYLE,
  furnitureCenter,
  isWalkable,
  MAPS,
  MYROOM_DOORWAY,
  type PlacedFurniture,
} from '@psv/shared';
import { describe, expect, test } from 'vitest';
import {
  buyFurniture,
  createHomeMaps,
  findFreeSpot,
  moveFurniture,
  nearestSeat,
  nearestSwitch,
  perchHeight,
  placeFurniture,
  placementProblem,
  rotateFurniture,
  sanitizeLayout,
  sanitizeStyle,
  seatByKey,
} from './home';

const at = (id: string, x: number, z: number, rot: PlacedFurniture['rot'] = 0) => ({
  id,
  x,
  z,
  rot,
});
const bed = at('furn_bed', 1, 1);

describe('배치 규칙', () => {
  test('모르는 가구·벽·문 앞·겹침을 가려낸다', () => {
    expect(placementProblem([], at('top_basic', 3, 3))).toBe('unknown');
    expect(placementProblem([], at('furn_bed', 0, 1))).toBe('outside');
    expect(placementProblem([], at('furn_bed', 9, 6))).toBeNull();
    expect(placementProblem([], at('furn_bed', 10, 6))).toBe('outside');
    // 돌리면 3×2칸이 된다
    expect(placementProblem([], at('furn_bed', 9, 6, 1))).toBe('outside');
    expect(placementProblem([], at('furn_plant', 5, 8))).toBe('doorway');
    expect(placementProblem([bed], at('furn_plant', 2, 3))).toBe('overlap');
    expect(placementProblem([bed], at('furn_plant', 3, 3))).toBeNull();
  });

  test('러그는 문 앞과 가구 밑에 깔 수 있고 러그끼리만 겹치지 못한다', () => {
    const rug = at('furn_rug_round', 4, 6);
    expect(placementProblem([], rug)).toBeNull();
    expect(placementProblem([bed], at('furn_rug_round', 1, 1))).toBeNull();
    expect(placementProblem([rug], at('furn_rug_long', 5, 5))).toBe('overlap');
  });

  test('옮길 때 자기 옛 자리는 겹침으로 보지 않고, 못 놓으면 배치가 그대로다', () => {
    const layout = [bed, at('furn_plant', 5, 1)];
    expect(placeFurniture(layout, at('furn_bed', 2, 2))).toEqual([
      at('furn_plant', 5, 1),
      at('furn_bed', 2, 2),
    ]);
    expect(placeFurniture(layout, at('furn_bed', 4, 1))).toBe(layout);
  });

  test('sanitizeLayout: 겹침·중복·모르는 것·가지지 않은 것을 뺀다', () => {
    const layout = [
      bed,
      at('furn_bed', 5, 1),
      at('furn_plant', 1, 1),
      at('nope', 4, 4),
      at('furn_tv', 5, 1),
    ];
    expect(sanitizeLayout(layout)).toEqual([bed, at('furn_tv', 5, 1)]);
    expect(sanitizeLayout(layout, ['furn_tv'])).toEqual([at('furn_tv', 5, 1)]);
  });

  test('네 번 돌리면 제자리, 벽 옆에서 돌려도 방 안에 남는다', () => {
    for (const id of ['furn_sofa', 'furn_bed', 'furn_desk', 'furn_kotatsu', 'furn_plant']) {
      const start = at(id, 5, 4);
      let item: PlacedFurniture = start;
      for (let i = 0; i < 4; i++) item = rotateFurniture(item);
      expect(item).toEqual(start);
    }
    const byWall = rotateFurniture(at('furn_sofa', 1, 8));
    expect(byWall.rot).toBe(1);
    expect(placementProblem([], byWall)).toBeNull();
  });

  test('moveFurniture는 칸에 맞추고 방 안으로 자른다', () => {
    expect(moveFurniture(bed, { x: 5.1, z: 4.4 })).toMatchObject({ x: 4, z: 3 });
    expect(moveFurniture(bed, { x: -9, z: 99 })).toMatchObject({ x: 1, z: 6 });
  });

  test('findFreeSpot: 빈자리를 찾고, 꽉 차면 null', () => {
    expect(findFreeSpot([bed], 'furn_plant')).toEqual(at('furn_plant', 3, 1));
    expect(findFreeSpot([], 'nope')).toBeNull();
  });
});

test('buyFurniture: 씅코인을 내고 한 번만 산다', () => {
  const p = { ...createProgress('p', '집사', 'female', 0), coin: 20 };
  const bought = buyFurniture(p, 'furn_bed');
  if (!bought.ok) throw new Error(bought.error);
  expect(bought.progress.coin).toBe(0);
  expect(bought.progress.ownedItems).toContain('furn_bed');
  expect(buyFurniture(bought.progress, 'furn_bed')).toEqual({ ok: false, error: 'ALREADY_OWNED' });
  expect(buyFurniture(bought.progress, 'furn_tv')).toEqual({ ok: false, error: 'NOT_ENOUGH_COIN' });
  expect(buyFurniture(p, 'top_basic')).toEqual({ ok: false, error: 'UNKNOWN_ITEM' });
});

describe('createHomeMaps', () => {
  test('주민은 가구에 막히고 씅질이는 올라앉는 가구 위를 다닌다. 러그는 둘 다 지나간다', () => {
    const shelf = at('furn_bookshelf', 5, 1);
    const maps = createHomeMaps([bed, shelf, at('furn_rug_long', 7, 4)]);
    const onBed = furnitureCenter(bed);
    expect(isWalkable(maps.walk, onBed)).toBe(false);
    expect(isWalkable(maps.cat, onBed)).toBe(true);
    expect(isWalkable(maps.cat, furnitureCenter(shelf))).toBe(false);
    expect(isWalkable(maps.walk, { x: 8, z: 5 })).toBe(true);
    expect(maps.cat.catSpots.furn_bed).toEqual(onBed);
    expect(perchHeight([bed], onBed)).toBe(0.55);
    expect(perchHeight([bed], { x: 5, z: 5 })).toBe(0);
  });

  test('setLayout은 같은 맵 객체를 바꾸고 원본 맵은 건드리지 않는다', () => {
    const maps = createHomeMaps([bed]);
    const { walk, cat } = maps;
    maps.setLayout([]);
    expect(isWalkable(walk, furnitureCenter(bed))).toBe(true);
    expect(cat.catSpots.furn_bed).toBeUndefined();
    expect(MAPS.myroom.catSpots).toEqual({ middle: { x: 6, z: 4.5 } });
  });

  test('시작 자리는 가구를 놓을 수 없는 문 앞 칸이라 언제나 비어 있다', () => {
    const { x, z } = MAPS.myroom.spawn;
    expect(MYROOM_DOORWAY).toContainEqual({ cx: Math.floor(x), cz: Math.floor(z) });
  });
});

describe('앉는 자리·스위치·벽지', () => {
  const sofa: PlacedFurniture = { id: 'furn_sofa', x: 4, z: 4, rot: 1 };
  const lamp: PlacedFurniture = { id: 'furn_lamp', x: 8, z: 1, rot: 0 };

  test('돌린 가구의 자리는 차지한 칸 안에 있고 앞면(+x)을 본다', () => {
    for (const i of [0, 1, 2]) {
      const s = seatByKey([sofa], `furn_sofa:${i}`);
      expect(s?.x).toBeCloseTo(4.5);
      expect(s?.z).toBeGreaterThan(4);
      expect(s?.z).toBeLessThan(7);
      expect(s?.ry).toBeCloseTo(Math.PI / 2);
    }
    expect(seatByKey([sofa], 'furn_sofa:3')).toBeNull();
    expect(seatByKey([], 'furn_sofa:0')).toBeNull();
  });

  test('가까운 빈자리를 고르고, 먼 곳·찬 자리·씅질이가 있는 가구는 뺀다', () => {
    const at = { x: 5.5, z: 6.5 };
    const first = nearestSeat([sofa], at, new Set(), null);
    expect(first).not.toBeNull();
    const next = nearestSeat([sofa], at, new Set([first?.key ?? '']), null);
    expect(next?.key).not.toBe(first?.key);
    expect(nearestSeat([sofa], { x: 9, z: 6 }, new Set(), null)).toBeNull();
    expect(nearestSeat([sofa], at, new Set(), { x: 4.5, z: 5 })).toBeNull();
  });

  test('곁의 켜고 끄는 가구만 고른다', () => {
    expect(nearestSwitch([sofa, lamp], { x: 8.5, z: 2.5 })?.id).toBe('furn_lamp');
    expect(nearestSwitch([sofa, lamp], { x: 5.5, z: 5 })).toBeNull();
  });

  test('모르거나 가지지 않은 벽지·바닥은 기본으로 바꾼다', () => {
    const style = { wall: 'wall_paw', floor: 'floor_check' };
    expect(sanitizeStyle(style)).toEqual(style);
    expect(sanitizeStyle(style, ['wall_paw'])).toEqual({ wall: 'wall_paw', floor: 'floor_wood' });
    expect(sanitizeStyle({ wall: 'floor_check', floor: 'x' })).toEqual(DEFAULT_HOME_STYLE);
  });
});
