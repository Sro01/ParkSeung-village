import {
  furnitureCenter,
  furnitureDef,
  groundHeight,
  PROP_SEATS,
  type MapDef,
  type SeatPose,
  type Vec2,
} from '@psv/shared';
import { edgeDistance, toWorld, type Layout } from './homeCells';

/** 이 거리(m) 안의 자리에 앉을 수 있다. 벽에 붙인 침대 곁에 서서 안쪽 자리(1.75m)까지 닿는다 */
export const SEAT_REACH_M = 2.1;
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
    }));
  });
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
    })),
  );
}

/** 없거나 틀린 key면 null */
export function seatByKey(seats: readonly SeatSpot[], key: string): SeatSpot | null {
  return seats.find((s) => s.key === key) ?? null;
}

/** 손이 닿는 빈자리. 물건마다 가장 가까운 하나씩, 가까운 순 */
export function nearSeats(
  seats: readonly SeatSpot[],
  at: Vec2,
  taken: ReadonlySet<string>,
): SeatSpot[] {
  const best = new Map<string, { seat: SeatSpot; d: number }>();
  for (const seat of seats) {
    const d = Math.hypot(seat.x - at.x, seat.z - at.z);
    if (d > SEAT_REACH_M || taken.has(seat.key)) continue;
    if (d < (best.get(seat.owner)?.d ?? Infinity)) best.set(seat.owner, { seat, d });
  }
  return [...best.values()].sort((a, b) => a.d - b.d).map(({ seat }) => seat);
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
