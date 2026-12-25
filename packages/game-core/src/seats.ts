import {
  furnitureCenter,
  furnitureDef,
  groundHeight,
  isWalkable,
  PROP_FOOTPRINTS,
  PROP_SEATS,
  type MapDef,
  type MapProp,
  type SeatPose,
  type Vec2,
} from '@psv/shared';
import { cellsOf, distanceTo, edgeDistance, toWorld, type Cells, type Layout } from './homeCells';
import { findPath } from './pathfinding';

/** 물건 가장자리에서 이 거리(m) 안이면 그 물건의 빈자리 어디에나 앉을 수 있다. 한 칸짜리 가구 너머로는 닿지 않는다 */
export const SEAT_REACH_M = 1.2;
/** 씅질이와 사람의 자리가 이보다 가까우면(m) 겹친다. 침대 옆자리(1m)와 소파 옆자리(0.8m)는 함께 쓴다 */
export const SEAT_OVERLAP_M = 0.6;

export interface SeatSpot {
  /** `${owner}:${자리 번호}` */
  key: string;
  /** 가구 id 또는 `prop:${map.props의 번호}` */
  owner: string;
  pose: SeatPose;
  x: number;
  z: number;
  /** 앉는 면의 높이(m, 땅 높이 포함) */
  y: number;
  /** 물건의 앞면을 보는 방향(0 = +z) */
  ry: number;
  /** 물건이 차지하는 범위(m) */
  area: Cells;
}

/** 마이룸 가구의 자리 */
export function homeSeats(layout: Layout): SeatSpot[] {
  return layout.flatMap((item) => {
    const def = furnitureDef(item.id);
    const ry = (item.rot * Math.PI) / 2;
    return (def?.seats ?? []).map((s, i) => ({
      key: `${item.id}:${i}`,
      owner: item.id,
      pose: s.pose,
      ...toWorld(furnitureCenter(item), ry, s),
      y: def?.perch ?? 0,
      ry,
      area: cellsOf(item),
    }));
  });
}

export function propArea({ kind, at, rotY }: MapProp): Cells {
  const { w, d } = PROP_FOOTPRINTS[kind];
  const a = toWorld(at, rotY, { x: -w / 2, z: -d / 2 });
  const b = toWorld(at, rotY, { x: w / 2, z: d / 2 });
  return {
    x0: Math.min(a.x, b.x),
    z0: Math.min(a.z, b.z),
    x1: Math.max(a.x, b.x),
    z1: Math.max(a.z, b.z),
  };
}

/** 맵 소품(벤치·그네)의 자리. 맵은 바뀌지 않으므로 한 번 만들어 들고 쓴다 */
export function mapSeats(map: MapDef): SeatSpot[] {
  return map.props.flatMap((prop, index) =>
    (PROP_SEATS[prop.kind] ?? []).map((s, i) => ({
      key: `prop:${index}:${i}`,
      owner: `prop:${index}`,
      pose: s.pose,
      ...toWorld(prop.at, prop.rotY, s),
      y: groundHeight(map, prop.at) + s.y,
      ry: prop.rotY,
      area: propArea(prop),
    })),
  );
}

/** 없거나 틀린 key면 null */
export function seatByKey(seats: readonly SeatSpot[], key: string): SeatSpot | null {
  return seats.find((s) => s.key === key) ?? null;
}

/** 자리에 손이 닿는지 재는 거리(m): 물건 가장자리까지. `SEAT_REACH_M`과 견준다 */
export function seatDistance(seat: SeatSpot, at: Vec2): number {
  return distanceTo(seat.area, at);
}

/** 손이 닿는 빈자리. 물건마다 가장 가까운 하나씩, 가까운 순 */
export function nearSeats(
  seats: readonly SeatSpot[],
  at: Vec2,
  taken: ReadonlySet<string>,
): SeatSpot[] {
  const best = new Map<string, { seat: SeatSpot; d: number }>();
  for (const seat of seats) {
    if (seatDistance(seat, at) > SEAT_REACH_M || taken.has(seat.key)) continue;
    const d = Math.hypot(seat.x - at.x, seat.z - at.z);
    if (d < (best.get(seat.owner)?.d ?? Infinity)) best.set(seat.owner, { seat, d });
  }
  return [...best.values()].sort((a, b) => a.d - b.d).map(({ seat }) => seat);
}

/** 앉은 사람이 일어나 설 곳: 자리에서 손이 닿고 입구까지 길이 있는 칸 가운데 중 from에 가장 가까운 곳. 없으면 null */
export function standSpot(map: MapDef, seat: SeatSpot, from: Vec2): Vec2 | null {
  const s = map.cellSize;
  const { x0, z0, x1, z1 } = seat.area;
  const cells: Vec2[] = [];
  for (let cz = Math.floor((z0 - SEAT_REACH_M) / s); cz * s < z1 + SEAT_REACH_M; cz++)
    for (let cx = Math.floor((x0 - SEAT_REACH_M) / s); cx * s < x1 + SEAT_REACH_M; cx++)
      cells.push({ x: (cx + 0.5) * s, z: (cz + 0.5) * s });
  const away = (p: Vec2) => Math.hypot(p.x - from.x, p.z - from.z);
  return (
    cells
      .filter((p) => isWalkable(map, p) && seatDistance(seat, p) <= SEAT_REACH_M)
      .sort((a, b) => away(a) - away(b))
      .find((p) => findPath(map, p, map.spawn)) ?? null
  );
}

/** 가구 위의 씅질이와 겹쳐 못 앉는 자리의 key. 바닥에 있는 씅질이는 아무 자리도 막지 않는다 */
export function seatsBlockedByCat(layout: Layout, cat: Vec2): Set<string> {
  const under = layout.filter((item) => edgeDistance(item, cat) === 0);
  return new Set(
    homeSeats(under)
      .filter((s) => Math.hypot(s.x - cat.x, s.z - cat.z) < SEAT_OVERLAP_M)
      .map((s) => s.key),
  );
}
