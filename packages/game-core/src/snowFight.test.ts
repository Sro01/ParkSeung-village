import {
  MAPS,
  PROP_FOOTPRINTS,
  SNOW_FREEZE_MS,
  SNOW_HIT_WINDOW_MS,
  SNOW_IMMUNE_MS,
  type MapDef,
  type MapProp,
} from '@psv/shared';
import { describe, expect, test } from 'vitest';
import { snowballAt, throwPath } from './snow';
import {
  DRY_BODY,
  dryBody,
  firstSnowTarget,
  flightEnd,
  hitBody,
  isFrozen,
  isWarm,
  nextBodyChange,
  sightHit,
  SNOW_BODY_HEIGHT,
  snowObstacles,
  snowOn,
  standBody,
  type Sight,
  type SnowBody,
} from './snowFight';

const SIZE = 30;
/** 눈밭 30×30. props가 차지하는 칸만 막힌다 */
function field(props: readonly MapProp[], walls: readonly [number, number][] = []): MapDef {
  const rows = Array.from({ length: SIZE }, () => Array<string>(SIZE).fill('.'));
  for (const { at } of props)
    for (let x = Math.floor(at.x - 1); x < at.x + 1; x++) rows[Math.floor(at.z)]![x] = '#';
  for (const [x, z] of walls) rows[z]![x] = '#';
  return {
    id: 'xmas',
    widthCells: SIZE,
    depthCells: SIZE,
    cellSize: 1,
    blocked: rows.map((r) => r.join('')),
    spawn: { x: 2, z: 2 },
    minigameEntrances: [],
    catSpots: {},
    hideSpots: [],
    decorationSlots: [],
    statue: null,
    props,
    portals: [],
    houses: [],
    snow: { warm: [{ at: { x: 5, z: 25 }, radius: 3 }] },
    surfaces: [],
  };
}

const SOUTH = 0;
const from = { x: 15, z: 5.5 };
/** from에서 남쪽으로 던진다 */
function land(map: MapDef, lift = 0, body = from, ry = SOUTH) {
  return flightEnd(map, snowObstacles(map), body, throwPath({ ...body, y: 0 }, ry, lift));
}
const fence = (z: number): MapProp => ({ kind: 'fence', at: { x: 15, z }, rotY: 0 });

describe('눈덩이가 터지는 곳', () => {
  test('빈 눈밭에서는 바닥에 닿아 터진다', () => {
    const { at } = land(field([]));
    expect(at.y).toBeCloseTo(0, 5);
    expect(at.z).toBeGreaterThan(from.z + 6);
    expect(at.z).toBeLessThan(from.z + 9);
  });

  test('낮은 울타리(1m)는 가까이서 던지면 넘고, 멀면 걸린다. 올려 던지면 멀어도 넘는다', () => {
    expect(land(field([fence(7.5)])).at.z).toBeGreaterThan(11);
    const far = field([fence(11.5)]);
    const hit = land(far).at;
    expect(hit.z).toBeCloseTo(11.4, 1);
    expect(hit.y).toBeGreaterThan(0);
    expect(hit.y).toBeLessThan(1);
    expect(land(far, 0.4).at.z).toBeGreaterThan(12);
  });

  test('높은 벽(표지석 2.2m)과 소품 없이 막힌 칸은 못 넘는다', () => {
    const stone: MapProp = { kind: 'monument', at: { x: 15, z: 9.5 }, rotY: 0 };
    expect(land(field([stone])).at.z).toBeCloseTo(9.2, 2);
    expect(land(field([], [[15, 9]]), 0.5).at.z).toBeCloseTo(9, 2);
  });

  test('벽에 붙어 서면 손이 벽 너머로 나가지 않고, 벽을 등지고 던지면 걸리지 않는다', () => {
    const map = field([], [[15, 6]]);
    const close = { x: 15.5, z: 5.9 };
    expect(land(map, 0, close)).toMatchObject({ t: 0, at: { z: 6 } });
    const back = land(map, 0, { x: 15.5, z: 6 }, Math.PI);
    expect(back.t).toBeGreaterThan(0.3);
  });

  test('크리스마스 마을의 눈 요새: 바로 뒤에서 던지면 낮은 벽은 넘고 높은 벽은 막힌다', () => {
    const map = MAPS.xmas;
    const obstacles = snowObstacles(map);
    /** 벽 앞면에서 gap만큼 떨어져 벽 쪽으로 던져, 벽 가운데를 얼마나 지나갔는지(m) */
    const past = (wall: MapProp, side: 1 | -1, gap: number): number => {
      const dir = { x: Math.sin(wall.rotY) * side, z: Math.cos(wall.rotY) * side };
      const back = PROP_FOOTPRINTS[wall.kind].d / 2 + gap;
      const body = { x: wall.at.x - dir.x * back, z: wall.at.z - dir.z * back };
      const path = throwPath({ ...body, y: 0 }, Math.atan2(dir.x, dir.z), 0);
      const { at } = flightEnd(map, obstacles, body, path);
      return (at.x - wall.at.x) * dir.x + (at.z - wall.at.z) * dir.z;
    };
    const walls = (kind: string) => map.props.filter((p) => p.kind === kind);
    expect(walls('snow_wall_low').length).toBeGreaterThan(0);
    expect(walls('snow_wall_high').length).toBeGreaterThan(0);
    for (const side of [1, -1] as const) {
      for (const wall of walls('snow_wall_low')) {
        expect(past(wall, side, 0.5)).toBeGreaterThan(0.5);
        // 멀리서 곧게 던지면 앞면이나 윗면 앞쪽에 걸린다
        expect(past(wall, side, 3.5)).toBeLessThan(0);
      }
      for (const wall of walls('snow_wall_high'))
        expect(past(wall, side, 0.5)).toBeCloseTo(-0.5, 5);
    }
  });

  test('맵 밖으로는 나가지 않는다', () => {
    const { at } = land(field([]), 1, { x: 15, z: 28 });
    expect(at.z).toBeGreaterThan(29);
    expect(at.z).toBeLessThan(31);
    expect(at.y).toBeGreaterThan(0);
  });
});

describe('눈덩이가 맞히는 대상', () => {
  const path = throwPath({ ...from, y: 0 }, SOUTH, 0);
  const person = (x: number, z: number) => ({ x, z, r: 0.45, y0: 0, y1: 1.8 });

  test('빠른 공도 몸을 건너뛰지 않고, 가까운 쪽이 먼저 맞는다', () => {
    const near = person(15.1, 8);
    const hit = firstSnowTarget(path, 0, 0.4, [person(15, 9), near]);
    expect(hit?.target).toBe(near);
    expect(hit?.at.z).toBeCloseTo(7.56, 1);
    // 구간을 어떻게 나눠 봐도 놓치지 않는다
    const hits = Array.from({ length: 40 }, (_, i) =>
      firstSnowTarget(path, i * 0.01, (i + 1) * 0.01, [near]),
    ).filter((h) => h !== null);
    expect(hits.length).toBeGreaterThan(0);
  });

  test('옆으로 비켜서거나 머리 위로 지나가면 맞지 않는다', () => {
    expect(firstSnowTarget(path, 0, 0.4, [person(15.6, 8)])).toBeNull();
    const high = throwPath({ ...from, y: 0 }, SOUTH, 1);
    expect(snowballAt(high, 0.4, { x: 0, y: 0, z: 0 }).y).toBeGreaterThan(1.8);
    expect(firstSnowTarget(high, 0, 0.6, [person(15, 9)])).toBeNull();
  });

  test('코앞에 붙어 선 사람도 맞는다', () => {
    expect(firstSnowTarget(path, 0, 0.05, [person(15, 5.8)])).not.toBeNull();
  });
});

test('따뜻한 자리는 반지름 안', () => {
  const map = field([]);
  expect(isWarm(map, { x: 5, z: 22.1 })).toBe(true);
  expect(isWarm(map, { x: 5, z: 21.9 })).toBe(false);
  expect(isWarm({ ...map, snow: undefined } as unknown as MapDef, { x: 5, z: 25 })).toBe(false);
});

describe('맞은 몸', () => {
  const hitAt = (...times: number[]) =>
    times.reduce<SnowBody>((body, t) => hitBody(body, t) ?? body, DRY_BODY);

  test('창 안에 3번 맞으면 잠시 얼고, 풀리면 눈이 없고 한동안 맞지 않는다', () => {
    const last = SNOW_HIT_WINDOW_MS - 1;
    const body = hitAt(0, 3000, last);
    const thaw = last + SNOW_FREEZE_MS;
    expect(snowOn(hitAt(0, 3000), 3000)).toBe(2);
    expect(isFrozen(body, thaw - 1)).toBe(true);
    expect(snowOn(body, thaw - 1)).toBe(3);
    expect(nextBodyChange(body, last + 1)).toBe(thaw);
    expect(isFrozen(body, thaw)).toBe(false);
    expect(snowOn(body, thaw)).toBe(0);
    expect(hitBody(body, thaw - 1)).toBeNull();
    expect(hitBody(body, thaw + SNOW_IMMUNE_MS - 1)).toBeNull();
    expect(snowOn(hitBody(body, thaw + SNOW_IMMUNE_MS)!, thaw + SNOW_IMMUNE_MS)).toBe(1);
  });

  test('창이 지난 눈은 녹아 얼지 않는다', () => {
    const body = hitAt(0, 3000);
    expect(nextBodyChange(body, 3000)).toBe(SNOW_HIT_WINDOW_MS);
    expect(snowOn(body, SNOW_HIT_WINDOW_MS)).toBe(1);
    expect(snowOn(body, 3000 + SNOW_HIT_WINDOW_MS)).toBe(0);
    expect(nextBodyChange(body, 3000 + SNOW_HIT_WINDOW_MS)).toBeNull();
    expect(isFrozen(hitAt(0, 3000, SNOW_HIT_WINDOW_MS), SNOW_HIT_WINDOW_MS)).toBe(false);
    expect(isFrozen(hitAt(0, 3000, 8000, 9000), 9000)).toBe(true);
  });

  test('따뜻한 곳에서 녹으면 처음부터 센다', () => {
    expect(snowOn(dryBody(hitAt(0, 100)), 200)).toBe(0);
    expect(snowOn(hitBody(dryBody(hitAt(0, 100)), 200)!, 200)).toBe(1);
  });
});

test('눈에서 본 곳: 가장 가까운 몸·벽·땅이고, 겹쳐 선 몸은 지나친다. 하늘이면 아무것도 없다', () => {
  const map = field([], [[10, 15]]);
  const walls = snowObstacles(map);
  const eye = { x: 10.5, y: 1.55, z: 10 };
  const out: Sight = { found: false, at: { x: 0, y: 0, z: 0 }, body: null };
  const body = (z: number) => ({ x: 10.5, z, r: 0.45, y0: 0, y1: 1.8 });
  const see = (dir: { x: number; y: number; z: number }, bodies = [body(10), body(13)]) =>
    sightHit(map, walls, bodies, eye, dir, 24, out);
  expect(see({ x: 0, y: 0, z: 1 }).body?.z).toBe(13);
  expect(out.at.z).toBeCloseTo(12.55);
  see({ x: 0, y: 0, z: 1 }, []);
  expect([out.found, out.body, out.at.z]).toEqual([true, null, 15]);
  const down = Math.SQRT1_2;
  see({ x: 0, y: -down, z: down }, []);
  expect(out.found).toBe(true);
  expect(out.at.y).toBeCloseTo(0);
  expect(out.at.z).toBeCloseTo(11.55);
  expect(see({ x: 0, y: down, z: -down }, []).found).toBe(false);
});

test('뛴 사람의 몸은 뜬 높이만큼 오르고, 접은 다리만큼 발밑이 더 빈다', () => {
  const body = { x: 0, z: 0, r: 0.45, y0: 0, y1: 0 };
  standBody(body, 0.5, 0);
  expect([body.y0, body.y1]).toEqual([0.5, 0.5 + SNOW_BODY_HEIGHT]);
  standBody(body, 0.5, 1);
  expect([body.y0, body.y1]).toEqual([2, 1.5 + SNOW_BODY_HEIGHT]);
});
