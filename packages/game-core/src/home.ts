import {
  furnitureCenter,
  furnitureDef,
  furnitureSize,
  DEFAULT_HOME_STYLE,
  homeStyleDef,
  MAPS,
  MYROOM_DOORWAY,
  type FurnitureRot,
  type HomeStyle,
  type MapDef,
  type PlacedFurniture,
  type PlayerProgress,
  type Vec2,
} from '@psv/shared';

const ROOM = MAPS.myroom;

type Layout = readonly PlacedFurniture[];

interface Cells {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** 차지하는 칸 범위(x1·z1은 포함하지 않음) */
function cellsOf(item: PlacedFurniture): Cells {
  const def = furnitureDef(item.id);
  const { w, d } = def ? furnitureSize(def, item.rot) : { w: 0, d: 0 };
  return { x0: item.x, z0: item.z, x1: item.x + w, z1: item.z + d };
}

const overlaps = (a: Cells, b: Cells) => a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1;

/** outside: 방 밖·벽, doorway: 문 앞, overlap: 다른 가구와 겹침 */
export type PlacementProblem = 'unknown' | 'outside' | 'doorway' | 'overlap';

/** 놓을 수 없는 이유. 같은 id의 가구는 하나뿐이라 자기 자신(옮기기 전 자리)은 보지 않는다 */
export function placementProblem(layout: Layout, item: PlacedFurniture): PlacementProblem | null {
  const def = furnitureDef(item.id);
  if (!def) return 'unknown';
  const c = cellsOf(item);
  if (c.x0 < 1 || c.z0 < 1 || c.x1 > ROOM.widthCells - 1 || c.z1 > ROOM.depthCells - 1)
    return 'outside';
  if (
    def.solid &&
    MYROOM_DOORWAY.some(({ cx, cz }) => overlaps(c, { x0: cx, z0: cz, x1: cx + 1, z1: cz + 1 }))
  )
    return 'doorway';
  // 까는 것(러그)끼리, 놓는 것끼리만 겹침을 따진다
  const clash = layout.some(
    (o) => o.id !== item.id && furnitureDef(o.id)?.solid === def.solid && overlaps(c, cellsOf(o)),
  );
  return clash ? 'overlap' : null;
}

/** 규칙에 어긋나는 가구를 뺀 배치. owned를 주면 가지지 않은 것도 뺀다 */
export function sanitizeLayout(layout: Layout, owned?: readonly string[]): PlacedFurniture[] {
  const out: PlacedFurniture[] = [];
  for (const { id, x, z, rot } of layout) {
    if (owned && !owned.includes(id)) continue;
    const item = { id, x, z, rot };
    if (out.some((o) => o.id === id) || placementProblem(out, item)) continue;
    out.push(item);
  }
  return out;
}

/** 새 가구나 옮긴 가구를 놓는다. 못 놓는 자리면 원래 배치 그대로 */
export function placeFurniture(layout: Layout, item: PlacedFurniture): Layout {
  if (placementProblem(layout, item)) return layout;
  return [...layout.filter((o) => o.id !== item.id), item];
}

/**
 * 90도 돌린 모습. 가운데를 되도록 지키고, 벽에 걸리면 방 안으로 밀어 넣는다.
 * 다른 가구와 겹치는지는 placementProblem으로 본다
 */
export function rotateFurniture(item: PlacedFurniture): PlacedFurniture {
  const def = furnitureDef(item.id);
  if (!def) return item;
  const rot = ((item.rot + 1) % 4) as FurnitureRot;
  const next = furnitureSize(def, rot);
  // 반 칸이 남을 때 가로로 눕힐 때와 세울 때의 반올림 방향을 반대로 해, 네 번 돌리면 제자리로 온다
  const half = Math.floor((def.w - def.d) / 2);
  const back = Math.floor((def.d - def.w) / 2);
  const turned =
    rot % 2 === 1
      ? { ...item, rot, x: item.x + half, z: item.z + back }
      : { ...item, rot, x: item.x - half, z: item.z - back };
  return moveFurniture(turned, { x: turned.x + next.w / 2, z: turned.z + next.d / 2 });
}

/** 가구 가운데가 at에 오도록 옮긴다(칸에 맞추고 방 안으로 자른다) */
export function moveFurniture(item: PlacedFurniture, at: Vec2): PlacedFurniture {
  const def = furnitureDef(item.id);
  if (!def) return item;
  const { w, d } = furnitureSize(def, item.rot);
  const fit = (v: number, size: number, cells: number) =>
    Math.min(cells - 1 - size, Math.max(1, Math.round(v - size / 2)));
  return {
    ...item,
    x: fit(at.x, w, ROOM.widthCells),
    z: fit(at.z, d, ROOM.depthCells),
  };
}

/** 새로 꺼낸 가구가 들어갈 첫 빈자리(안쪽 벽부터). 어느 방향으로도 자리가 없으면 null */
export function findFreeSpot(layout: Layout, id: string): PlacedFurniture | null {
  for (const rot of [0, 1] as const)
    for (let z = 1; z < ROOM.depthCells - 1; z++)
      for (let x = 1; x < ROOM.widthCells - 1; x++) {
        const item: PlacedFurniture = { id, x, z, rot };
        if (!placementProblem(layout, item)) return item;
      }
  return null;
}

export type BuyFurnitureError = 'UNKNOWN_ITEM' | 'ALREADY_OWNED' | 'NOT_ENOUGH_COIN';

/** 가구·벽지·바닥을 산다 */
export function buyFurniture(
  p: PlayerProgress,
  id: string,
): { ok: true; progress: PlayerProgress } | { ok: false; error: BuyFurnitureError } {
  const def = furnitureDef(id) ?? homeStyleDef(id);
  if (!def) return { ok: false, error: 'UNKNOWN_ITEM' };
  if (def.price === 0 || p.ownedItems.includes(id)) return { ok: false, error: 'ALREADY_OWNED' };
  if (p.coin < def.price) return { ok: false, error: 'NOT_ENOUGH_COIN' };
  return {
    ok: true,
    progress: { ...p, coin: p.coin - def.price, ownedItems: [...p.ownedItems, id] },
  };
}

/** 그 자리에서 씅질이가 딛는 높이(m): 올라앉을 수 있는 가구 위면 그 윗면, 아니면 바닥 */
export function perchHeight(layout: Layout, at: Vec2): number {
  let h = 0;
  for (const item of layout) {
    const perch = furnitureDef(item.id)?.perch;
    if (!perch) continue;
    const c = cellsOf(item);
    if (at.x >= c.x0 && at.x < c.x1 && at.z >= c.z0 && at.z < c.z1) h = Math.max(h, perch);
  }
  return h;
}

/** 모르거나 가지지 않은 벽지·바닥은 기본으로 바꾼다(owned를 안 주면 소유는 보지 않는다) */
export function sanitizeStyle(style: HomeStyle, owned?: readonly string[]): HomeStyle {
  const pick = (slot: 'wall' | 'floor') => {
    const def = homeStyleDef(style[slot]);
    const ok = def?.slot === slot && (def.price === 0 || !owned || owned.includes(def.id));
    return ok ? def.id : DEFAULT_HOME_STYLE[slot];
  };
  return { wall: pick('wall'), floor: pick('floor') };
}

// 가구 가장자리에서 이 거리(m) 안이면 앉거나 스위치를 누를 수 있다
const REACH_M = 1.2;

function edgeDistance(item: PlacedFurniture, at: Vec2): number {
  const c = cellsOf(item);
  return Math.hypot(Math.max(c.x0 - at.x, 0, at.x - c.x1), Math.max(c.z0 - at.z, 0, at.z - c.z1));
}

export interface SeatSpot {
  /** `${가구 id}:${자리 번호}` */
  key: string;
  furnitureId: string;
  pose: 'sit' | 'lie';
  x: number;
  z: number;
  /** 앉는 면의 높이(m) */
  y: number;
  /** 가구 앞면을 보는 방향(0 = +z) */
  ry: number;
}

function seatsOf(item: PlacedFurniture): SeatSpot[] {
  const def = furnitureDef(item.id);
  const center = furnitureCenter(item);
  const ry = (item.rot * Math.PI) / 2;
  const cos = Math.cos(ry);
  const sin = Math.sin(ry);
  return (def?.seats ?? []).map((s, i) => ({
    key: `${item.id}:${i}`,
    furnitureId: item.id,
    pose: s.pose,
    x: center.x + s.x * cos + s.z * sin,
    z: center.z - s.x * sin + s.z * cos,
    y: def?.perch ?? 0,
    ry,
  }));
}

/** 지금 배치에 있는 자리. 없거나 틀린 key면 null */
export function seatByKey(layout: Layout, key: string): SeatSpot | null {
  for (const item of layout) for (const seat of seatsOf(item)) if (seat.key === key) return seat;
  return null;
}

/** 손이 닿는 빈자리 중 가장 가까운 것. 씅질이(cat)가 올라가 있는 가구에는 못 앉는다 */
export function nearestSeat(
  layout: Layout,
  at: Vec2,
  taken: ReadonlySet<string>,
  cat: Vec2 | null,
): SeatSpot | null {
  let best: SeatSpot | null = null;
  let bestD = Infinity;
  for (const item of layout) {
    if (edgeDistance(item, at) > REACH_M || (cat && edgeDistance(item, cat) === 0)) continue;
    for (const seat of seatsOf(item)) {
      const d = Math.hypot(seat.x - at.x, seat.z - at.z);
      if (taken.has(seat.key) || d >= bestD) continue;
      best = seat;
      bestD = d;
    }
  }
  return best;
}

/** 손이 닿는 켜고 끄는 가구 중 가장 가까운 것 */
export function nearestSwitch(layout: Layout, at: Vec2): PlacedFurniture | null {
  let best: PlacedFurniture | null = null;
  let bestD = REACH_M;
  for (const item of layout) {
    const d = edgeDistance(item, at);
    if (!furnitureDef(item.id)?.switchable || d > bestD) continue;
    best = item;
    bestD = d;
  }
  return best;
}

export interface HomeMaps {
  /** 주민이 다니는 맵(놓는 가구가 모두 막는다) */
  readonly walk: MapDef;
  /** 씅질이가 다니는 맵(올라앉는 가구 위도 다닌다). catSpots = 가구 윗면과 방 가운데 */
  readonly cat: MapDef;
  /** 배치가 바뀌면 두 맵의 격자를 그 자리에서 바꾼다(들고 있는 쪽은 다시 받을 필요가 없다) */
  setLayout(layout: Layout): void;
}

function blockedBy(items: Layout): string[] {
  const rows = ROOM.blocked.map((r) => [...r]);
  for (const item of items) {
    const c = cellsOf(item);
    for (const row of rows.slice(c.z0, c.z1)) row.fill('#', c.x0, c.x1);
  }
  return rows.map((r) => r.join(''));
}

export function createHomeMaps(layout: Layout = []): HomeMaps {
  const walk: MapDef = { ...ROOM };
  const cat: MapDef = { ...ROOM };
  const setLayout = (next: Layout) => {
    const solid = next.filter((i) => furnitureDef(i.id)?.solid);
    walk.blocked = blockedBy(solid);
    cat.blocked = blockedBy(solid.filter((i) => furnitureDef(i.id)?.perch === null));
    const spots: Record<string, Vec2> = { ...ROOM.catSpots };
    for (const i of solid) if (furnitureDef(i.id)?.perch) spots[i.id] = furnitureCenter(i);
    cat.catSpots = spots;
  };
  setLayout(layout);
  return { walk, cat, setLayout };
}
