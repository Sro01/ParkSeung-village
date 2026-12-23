import {
  furnitureCenter,
  furnitureDef,
  MAPS,
  type CatAct,
  type FurnitureCatUse,
  type PlacedFurniture,
  type Vec2,
} from '@psv/shared';
import { blockCells, cellsOf, toWorld, walkGrid, type Layout } from './homeCells';
import { homeSeats, SEAT_OVERLAP_M, type SeatSpot } from './seats';

const ROOM = MAPS.myroom;
const MIDDLE: Vec2 = { x: ROOM.widthCells / 2, z: ROOM.depthCells / 2 };
// 가구 앞면에서 벽까지 이만큼(m)도 안 되면 앞을 볼 때 머리가 벽을 향한다
const OPEN_FRONT_M = 2;
// 침대·소파의 바로 옆자리까지만. 침대 발치(1.16m)는 옆이 아니다
const BESIDE_M = 1.1;
// 숨숨집 바닥판의 높이
const INSIDE_Y = 0.12;
// 기둥에 앞발이 닿게 설 때 기둥 가운데에서 몸 가운데까지
const SCRATCH_DIST = 0.55;

/** 초대한 씅질이가 가구를 쓰는 자리 */
export interface GuestSpot {
  /** `${가구 id}:${catUses 번호}` */
  key: string;
  act: CatAct;
  /** 서버에서 씅질이가 서는 곳(createHomeMaps의 cat 맵에서 갈 수 있다) */
  at: Vec2;
  /** 자리를 잡은 뒤 바라보는 방향 */
  ry: number;
  /** 화면에 그릴 곳 */
  place: Vec2 & { y: number };
  /** 사람이 앉거나 누운 자리의 바로 옆 */
  beside: boolean;
}

const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);
const yawTo = (from: Vec2, to: Vec2) => Math.atan2(to.x - from.x, to.z - from.z);
const isOpen = (grid: readonly string[], p: Vec2) =>
  grid[Math.floor(p.z)]?.[Math.floor(p.x)] === '.';

const seatsIn = (layout: Layout, occupied: ReadonlySet<string>) =>
  homeSeats(layout).filter((s) => occupied.has(s.key));

/** 못 올라가는 가구와 사람이 앉은 칸만 막은 격자. 그래야 같은 침대·소파의 남은 자리로 갈 수 있다 */
export function catGrid(layout: Layout, occupied: ReadonlySet<string>): string[] {
  const walls = layout.filter((i) => {
    const def = furnitureDef(i.id);
    return def?.solid && def.perch === null;
  });
  const people = seatsIn(layout, occupied).map((s) => {
    const x0 = Math.floor(s.x);
    const z0 = Math.floor(s.z);
    return { x0, z0, x1: x0 + 1, z1: z0 + 1 };
  });
  return blockCells([...walls.map(cellsOf), ...people]);
}

/** 문 앞에서 걸어서 닿는 칸만 남긴 격자(findPath는 모서리를 비스듬히 지나지 않아 네 방향만 보면 같다) */
function reachable(grid: readonly string[]): string[] {
  const seen = grid.map((r) => [...r].map(() => '#'));
  const queue: [number, number][] = [[Math.floor(ROOM.spawn.x), Math.floor(ROOM.spawn.z)]];
  for (let next = queue.pop(); next; next = queue.pop()) {
    const [x, z] = next;
    const row = seen[z];
    if (!row || grid[z]?.[x] !== '.' || row[x] === '.') continue;
    row[x] = '.';
    queue.push([x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]);
  }
  return seen.map((r) => r.join(''));
}

/** 가구 앞면을 보되, 앉는 자리가 없는 가구이거나 앞이 벽에 막혔으면 방 가운데를 본다 */
function restYaw(item: PlacedFurniture, at: Vec2): number {
  const c = cellsOf(item);
  const gap = [ROOM.depthCells - 1 - c.z1, ROOM.widthCells - 1 - c.x1, c.z0 - 1, c.x0 - 1][
    item.rot
  ];
  const front = furnitureDef(item.id)?.seats !== undefined && (gap ?? 0) >= OPEN_FRONT_M;
  return front ? (item.rot * Math.PI) / 2 : yawTo(at, MIDDLE);
}

type Located = Pick<GuestSpot, 'at' | 'ry' | 'place'>;

/** floor = 문 앞에서 닿는 빈 바닥. 옆 칸이 모두 막혔으면 null */
function locate(
  item: PlacedFurniture,
  use: FurnitureCatUse,
  floor: readonly string[],
): Located | null {
  const ry = (item.rot * Math.PI) / 2;
  const spot = toWorld(furnitureCenter(item), ry, use);
  if (use.act === 'rest') {
    const y = furnitureDef(item.id)?.perch ?? 0;
    return { at: spot, ry: restYaw(item, spot), place: { ...spot, y } };
  }
  const beside = (yaw: number, d: number) => toWorld(spot, yaw, { x: 0, z: d });
  if (use.act === 'inside') {
    const at = beside(ry, 1);
    return isOpen(floor, at) ? { at, ry, place: { ...spot, y: INSIDE_Y } } : null;
  }
  // 기둥은 앞면부터 네 옆을 본다
  for (const turn of [0, 1, 3, 2]) {
    const yaw = ry + (turn * Math.PI) / 2;
    const at = beside(yaw, 1);
    if (isOpen(floor, at))
      return { at, ry: yawTo(at, spot), place: { ...beside(yaw, SCRATCH_DIST), y: 0 } };
  }
  return null;
}

/** 앉은 사람과 관계없이 배치가 만드는 자리 전부. key마다 놓이는 곳이 늘 같다 */
function layoutSpots(layout: Layout): (Omit<GuestSpot, 'beside'> & { owner: string })[] {
  const cat = reachable(catGrid(layout, new Set()));
  const walk = walkGrid(layout);
  const floor = cat.map((row, z) =>
    [...row].map((cell, x) => (walk[z]?.[x] === '.' ? cell : '#')).join(''),
  );
  return layout.flatMap((item) =>
    (furnitureDef(item.id)?.catUses ?? []).flatMap((use, i) => {
      const located = locate(item, use, floor);
      return located ? [{ key: `${item.id}:${i}`, owner: item.id, act: use.act, ...located }] : [];
    }),
  );
}

/** 씅질이가 지금 갈 수 있는 자리. 사람이 앉은 자리(occupied = SeatSpot.key)와 문 앞에서 닿지 않는 자리는 뺀다 */
export function guestSpots(layout: Layout, occupied: ReadonlySet<string>): GuestSpot[] {
  const people = seatsIn(layout, occupied);
  const reach = reachable(catGrid(layout, occupied));
  const near = (s: SeatSpot, owner: string, at: Vec2, d: number) =>
    s.owner === owner && dist(s, at) < d;
  return layoutSpots(layout)
    .filter(
      ({ owner, at }) =>
        isOpen(reach, at) && !people.some((s) => near(s, owner, at, SEAT_OVERLAP_M)),
    )
    .map(({ owner, ...spot }) => ({
      ...spot,
      beside: spot.act === 'rest' && people.some((s) => near(s, owner, spot.at, BESIDE_M)),
    }));
}

/** 서버 `CatState.spot`을 그릴 자리로. 배치에 없으면 null. 앉은 사람을 보지 않아 beside는 늘 false */
export function guestSpotByKey(layout: Layout, key: string): GuestSpot | null {
  const spot = layoutSpots(layout).find((s) => s.key === key);
  return spot
    ? { key, act: spot.act, at: spot.at, ry: spot.ry, place: spot.place, beside: false }
    : null;
}
