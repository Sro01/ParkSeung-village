import {
  nearSeats,
  nearSwitches,
  SEAT_REACH_M,
  seatByKey,
  seatDistance,
  type SeatSpot,
} from '@psv/game-core';
import {
  ENTRANCE_RADIUS,
  furnitureCenter,
  groundHeight,
  HOUSE_RADIUS,
  INTERACT_RANGE,
  INTERACT_RANGE_SLACK,
  PORTAL_RADIUS,
  STATUE_RADIUS,
  isWalkable,
  type CatMood,
  type ExclusiveInteractionId,
  type InteractionId,
  type MapDef,
  type MinigameId,
  type PlacedFurniture,
  type PortalMap,
  type RoomKind,
  type SeatPose,
  type TreatKind,
  type Vec2,
} from '@psv/shared';
import type { ResidentClip } from './avatars';

/** 주민 몸 반지름(m). 서버는 점으로 검사하므로 이만큼 넉넉히 막으면 서버가 거부할 이동이 없다 */
export const PLAYER_RADIUS = 0.25;
// 한 번에 이보다 길게 옮기지 않는다(얇은 막힌 칸을 건너뛰지 않게)
const MAX_SUBSTEP = 0.2;

/** 몸의 네 모서리가 모두 통행 칸이면 설 수 있다 */
export function canStand(map: MapDef, x: number, z: number): boolean {
  const r = PLAYER_RADIUS;
  return (
    isWalkable(map, { x: x - r, z: z - r }) &&
    isWalkable(map, { x: x + r, z: z - r }) &&
    isWalkable(map, { x: x - r, z: z + r }) &&
    isWalkable(map, { x: x + r, z: z + r })
  );
}

/**
 * step만큼 옮긴다. 막히면 x·z를 따로 시도해 벽을 따라 미끄러진다. 결과는 out에 써서 돌려준다(프레임마다 객체를 만들지 않게).
 */
export function moveBody(map: MapDef, from: Vec2, step: Vec2, out: Vec2): Vec2 {
  out.x = from.x;
  out.z = from.z;
  const dist = Math.hypot(step.x, step.z);
  if (dist < 1e-6) return out;
  const steps = Math.ceil(dist / MAX_SUBSTEP);
  const dx = step.x / steps;
  const dz = step.z / steps;
  // 서버가 맞춰 준 자리가 몸 반지름만큼 벽에 붙어 있으면 점 검사로 빠져나오게 한다
  const free = canStand(map, out.x, out.z)
    ? (x: number, z: number) => canStand(map, x, z)
    : (x: number, z: number) => isWalkable(map, { x, z });
  for (let i = 0; i < steps; i++) {
    if (free(out.x + dx, out.z + dz)) {
      out.x += dx;
      out.z += dz;
    } else if (dx !== 0 && free(out.x + dx, out.z)) out.x += dx;
    else if (dz !== 0 && free(out.x, out.z + dz)) out.z += dz;
    else break;
  }
  return out;
}

/** 한 프레임 걷기. dir은 월드 방향(길이 1을 넘으면 1로 자름), maxSpeed는 m/s */
export function stepPlayer(
  map: MapDef,
  from: Vec2,
  dir: Vec2,
  maxSpeed: number,
  dtMs: number,
  out: Vec2,
): Vec2 {
  const k = (maxSpeed * (dtMs / 1000)) / Math.max(1, Math.hypot(dir.x, dir.z));
  return moveBody(map, from, { x: dir.x * k, z: dir.z * k }, out);
}

export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** 바라보는 방향(ry)을 목표 쪽으로 최단 경로로 k만큼 돌린다. 결과는 [-π, π](서버는 ±2π 밖의 move를 버린다) */
export function turnToward(from: number, to: number, k: number): number {
  return wrapAngle(from + wrapAngle(to - from) * k);
}

// 안겨 있거나 무릎·배 위면 같은 자리라 바라볼 방향이 없다
const FACE_MIN_DIST = 0.3;

/** 내 자리에서 씅질이나 모닥불을 바라보는 방향. 몸에 붙어 있으면 null */
export function yawToward(me: Vec2, to: Vec2): number | null {
  const dx = to.x - me.x;
  const dz = to.z - me.z;
  return Math.hypot(dx, dz) < FACE_MIN_DIST ? null : Math.atan2(dx, dz);
}

/** 반경 안에서 가장 가까운 미니게임 입구 */
export function entranceNear(map: MapDef, me: Vec2): MinigameId | null {
  let best: { id: MinigameId; d: number } | null = null;
  for (const e of map.minigameEntrances) {
    const d = Math.hypot(e.at.x - me.x, e.at.z - me.z);
    if (d <= ENTRANCE_RADIUS && (!best || d < best.d)) best = { id: e.minigame, d };
  }
  return best?.id ?? null;
}

/**
 * 지금 열린 포털이 가는 맵들. 이벤트 포털은 이벤트 동안에만, 나머지는 다른 맵에서는 늘(돌아가는 길),
 * 박승마을에서는 공개 채널(다 열린 마을)과 반전된 친구 마을에서 열린다
 */
export function openPortals(
  map: MapDef,
  kind: RoomKind,
  revealed: boolean,
  eventOpen: boolean,
): PortalMap[] {
  const usual = map.id !== 'parkseung' || kind === 'public' || revealed;
  return map.portals.filter((p) => (p.event ? eventOpen : usual)).map((p) => p.to);
}

/** 반경 안의 열린 포털이 가는 맵 */
export function portalNear(map: MapDef, me: Vec2, open: readonly PortalMap[]): PortalMap | null {
  for (const p of map.portals) {
    if (!open.includes(p.to)) continue;
    if (Math.hypot(p.at.x - me.x, p.at.z - me.z) <= (p.radius ?? PORTAL_RADIUS)) return p.to;
  }
  return null;
}

/** 문 앞에 선 집 번호. 집끼리는 반경이 겹치지 않는다 */
export function houseNear(map: MapDef, me: Vec2): number | null {
  const i = map.houses.findIndex(
    ({ door }) => Math.hypot(door.x - me.x, door.z - me.z) <= HOUSE_RADIUS,
  );
  return i < 0 ? null : i;
}

/** 씅질이 석상 곁(북어를 받을 수 있는 거리) */
export function statueNear(map: MapDef, me: Vec2): boolean {
  return (
    map.statue !== null && Math.hypot(map.statue.x - me.x, map.statue.z - me.z) <= STATUE_RADIUS
  );
}

/** 씬이 바뀔 때만 알려 주는 내 주변 상태(물건·장소 버튼과 씅질이 버튼이 이것으로 정해진다) */
export interface SceneStatus {
  /** 반경 안의 미니게임 입구 */
  entrance: MinigameId | null;
  /** 씅질이 석상 곁 */
  statue: boolean;
  /** 반경 안의 열린 포털이 가는 맵 */
  portal: PortalMap | null;
  /** 문 앞에 선 집 번호(공개 채널에서도 채운다) */
  house: number | null;
  /** 씅질이가 상호작용 거리 안(catInReach) */
  nearCat: boolean;
  /** 씅질이 메뉴를 열 수 있다(createCatPresence) */
  canCallCat: boolean;
  /** 씅질이가 나에게 북어를 요구 중 */
  demandedMe: boolean;
  chased: boolean;
  exclusive: '' | ExclusiveInteractionId;
  mood: CatMood;
  /** 바닥·가구·벤치·그네에 앉거나 누워 있다(씅질이를 무릎·배에 올린 것 포함) */
  seated: boolean;
  /** 눈덩이를 맞고 얼어 있다. 녹을 때까지 아무것도 못 한다(서버도 거절한다) */
  frozen: boolean;
  /** 손이 닿는 꾸밀 수 있는 눈사람의 id */
  snowman: string | null;
  /** 여기서 받을 수 있는 간식(모닥불 곁·핫초코 가판대 앞) */
  treatSpot: TreatKind | null;
  /** 손에 든 간식 */
  treat: '' | TreatKind;
  /** 지금 바닥에 앉아도 된다(채팅창의 🪑) */
  canSit: boolean;
  /** 지금 점프를 누르면 할 일(jumpUse) */
  jump: JumpUse | null;
}

export type JumpUse = 'stand' | 'hop';

/**
 * 점프 누름의 뜻. 앉아 있으면 일어나기다. 손에 든 것·독점과 상관없이 받아 앉은 채 갇히지 않게 한다.
 * still = 얼었거나 연타·연출·꾸미기 중이라 아무것도 못 한다. cannotHop = 서 있어도 못 뛴다. 공중인지는 보지 않는다
 */
export function jumpUse(s: {
  still: boolean;
  seated: boolean;
  cannotHop: boolean;
}): JumpUse | null {
  if (s.still) return null;
  if (s.seated) return 'stand';
  return s.cannotHop ? null : 'hop';
}

export const EMPTY_STATUS: SceneStatus = {
  entrance: null,
  statue: false,
  portal: null,
  house: null,
  nearCat: false,
  canCallCat: false,
  demandedMe: false,
  chased: false,
  exclusive: '',
  mood: 'normal',
  seated: false,
  frozen: false,
  snowman: null,
  treatSpot: null,
  treat: '',
  canSit: false,
  jump: null,
};

/** 가구·소품 버튼. target: 자리는 SeatSpot.key, 켜고 끄기는 가구 id */
interface ThingUse {
  kind: SeatPose | 'switchOn' | 'switchOff';
  target: string;
}

/** 장소 버튼 */
type PlaceUse =
  | { kind: 'portal'; target: PortalMap }
  | { kind: 'snowman'; target: string }
  | { kind: 'treat'; target: TreatKind }
  | { kind: 'house'; target: number }
  | { kind: 'statue'; target: 'statue' }
  | { kind: 'minigame'; target: MinigameId };

/** 물건·장소 버튼 하나가 무엇을 하는지 */
export type FloatUse = ThingUse | PlaceUse;

interface FloatAt {
  /** 물건마다 하나(SeatSpot.owner, 가구 id, 장소 이름) */
  key: string;
  x: number;
  /** 버튼 아래 끝의 높이 */
  y: number;
  z: number;
}

export type ThingSpot = ThingUse & FloatAt;
/** 물건·장소 위에 떠 있는 버튼 하나와 그 자리(월드 좌표) */
export type FloatSpot = FloatUse & FloatAt;

// 경계에서 버튼이 바뀌며 떨리지 않게 조금 더 붙든다. 서버가 받아 주는 거리(+INTERACT_RANGE_SLACK)보다는 안쪽이다
const REACH_KEEP = INTERACT_RANGE + INTERACT_RANGE_SLACK / 2;

/** 씅질이가 상호작용 거리 안인지. was = 지난번 답 */
export const catInReach = (gap: number, was: boolean) => gap <= (was ? REACH_KEEP : INTERACT_RANGE);

// 씅질이 버튼은 이보다 멀어져야 사라진다(m)
const CALL_KEEP = 4;
// 나무 사이나 화면 끝에서 깜빡이지 않게, 이만큼 이어서 안 보여야 사라진다
const UNSEEN_KEEP_MS = 400;

export interface CatPresence {
  /**
   * 씅질이 버튼을 띄울지. mine = 내가 데리고 있다(거리·가림과 상관없이 늘 띄운다), gap = 씅질이까지(m).
   * sees는 비싸서 가까울 때만 부른다
   */
  update(dtMs: number, mine: boolean, gap: number, sees: () => boolean): boolean;
}

export function createCatPresence(): CatPresence {
  let shown = false;
  let unseenMs = 0;
  return {
    update(dtMs, mine, gap, sees) {
      const near = gap <= (shown ? CALL_KEEP : INTERACT_RANGE);
      const seen = mine || (near && sees());
      unseenMs = seen ? 0 : unseenMs + dtMs;
      shown = seen || (near && shown && unseenMs < UNSEEN_KEEP_MS);
      return shown;
    },
  };
}

/** 가구·소품 버튼의 최대 수 */
export const MAX_FLOATS = 2;
// 걷는 동안 버튼이 깜빡이지 않게: 새 자리는 손이 닿는 거리보다 이만큼 안쪽에 와야 뜨고,
// 떠 있던 것은 다른 것이 이만큼 더 가까워야 바뀐다
const FLOAT_ENTER_M = 0.15;
const FLOAT_KEEP_M = 0.3;
// 앉는 면·바닥에서 버튼 아래 끝까지
const SEAT_FLOAT_LIFT = 0.4;
// 켜고 끄는 버튼 아래 끝의 높이. 화면이 있는 것은 화면을 가리지 않게 그 위에 둔다
const SWITCH_FLOAT_Y = 1.3;
const SCREEN_FLOAT_Y: Readonly<Record<string, number>> = { furn_tv: 1.55, furn_billboard: 1.92 };

/** prev(지금 떠 있는 것)를 받는 것은 걷는 동안 버튼이 깜빡이거나 바뀌지 않게 붙들기 위해서다 */
export function floatsNear(
  seats: readonly SeatSpot[],
  layout: readonly PlacedFurniture[],
  me: Vec2,
  taken: ReadonlySet<string>,
  off: ReadonlySet<string>,
  prev: readonly ThingSpot[],
): ThingSpot[] {
  const dist = (p: Vec2) => Math.hypot(p.x - me.x, p.z - me.z);
  const found: { float: ThingSpot; d: number; rank: number }[] = [];
  const add = (float: ThingSpot, d: number, shown: boolean) =>
    found.push({ float, d, rank: shown ? d - FLOAT_KEEP_M : d });

  for (const nearest of nearSeats(seats, me, taken)) {
    const shown = prev.find((f) => f.key === nearest.owner);
    if (!shown && seatDistance(nearest, me) > SEAT_REACH_M - FLOAT_ENTER_M) continue;
    const held = shown && !taken.has(shown.target) ? seatByKey(seats, shown.target) : null;
    // 같은 물건의 자리는 손이 닿는 거리가 모두 같다
    const keep = held !== null && dist(held) <= dist(nearest) + FLOAT_KEEP_M;
    const { owner, pose, key, x, y, z } = keep ? held : nearest;
    const float = { key: owner, kind: pose, target: key, x, y: y + SEAT_FLOAT_LIFT, z };
    add(float, dist(float), shown !== undefined);
  }
  for (const item of nearSwitches(layout, me)) {
    const kind = off.has(item.id) ? 'switchOn' : 'switchOff';
    const float = {
      key: item.id,
      kind,
      target: item.id,
      ...furnitureCenter(item),
      y: SCREEN_FLOAT_Y[item.id] ?? SWITCH_FLOAT_Y,
    } as const;
    add(
      float,
      dist(float),
      prev.some((f) => f.key === item.id),
    );
  }
  return found
    .sort((a, b) => a.rank - b.rank)
    .slice(0, MAX_FLOATS)
    .sort((a, b) => a.d - b.d)
    .map(({ float }) => float);
}

// 장소마다 버튼 아래 끝의 높이(m). 간판·불꽃·석상을 가리지 않는 만큼 띄운다
const PORTAL_FLOAT_Y = 2.9;
const GATE_FLOAT_Y = 3.3;
const STATUE_FLOAT_Y = 2.7;
const TREAT_FLOAT_Y: Readonly<Record<TreatKind, number>> = { marshmallow: 1.5, cocoa: 1.7 };
// 문패 가운데에서 위로
const HOUSE_FLOAT_LIFT = 0.35;

/**
 * 곁의 장소에서 지금 할 수 있는 일. 앞의 것이 자리를 먼저 잡고 E키도 먼저 받는다.
 * 포털·집·석상·입구는 맵에서 반경이 겹치지 않고, 앉아 있으면 일어나서 한다.
 * 쫓기거나 씅질이를 데리고 있으면 손이 비지 않아 간식을 못 받는다(서버도 거절한다)
 */
export function placesNear(
  map: MapDef,
  s: SceneStatus,
  /** 그 눈사람 위에서 버튼을 띄울 자리 */
  snowmanFloat: (id: string) => Readonly<Vec2 & { y: number }> | null,
): FloatSpot[] {
  const found: FloatSpot[] = [];
  const over = (key: string, use: PlaceUse, at: Vec2 | null | undefined, lift: number) => {
    if (at) found.push({ ...use, key, x: at.x, y: groundHeight(map, at) + lift, z: at.z });
  };
  const { portal, snowman, treatSpot, house, entrance } = s;
  if (portal && !s.seated) {
    const at = map.portals.find((p) => p.to === portal)?.at;
    over('place:portal', { kind: 'portal', target: portal }, at, PORTAL_FLOAT_Y);
  }
  const top = snowman === null ? null : snowmanFloat(snowman);
  if (snowman !== null && top)
    found.push({
      kind: 'snowman',
      target: snowman,
      key: 'place:snowman',
      x: top.x,
      y: top.y,
      z: top.z,
    });
  if (treatSpot && !s.treat && !s.chased && !s.exclusive) {
    const at = map.treats?.[treatSpot === 'cocoa' ? 'cocoa' : 'fire'];
    over('place:treat', { kind: 'treat', target: treatSpot }, at, TREAT_FLOAT_Y[treatSpot]);
  }
  if (s.seated) return found;
  const sign = house === null ? undefined : map.houses[house]?.sign;
  if (house !== null && sign)
    over('place:house', { kind: 'house', target: house }, sign, sign.y + HOUSE_FLOAT_LIFT);
  if (s.statue)
    over('place:statue', { kind: 'statue', target: 'statue' }, map.statue, STATUE_FLOAT_Y);
  if (entrance) {
    const at = map.minigameEntrances.find((e) => e.minigame === entrance)?.at;
    over('place:entrance', { kind: 'minigame', target: entrance }, at, GATE_FLOAT_Y);
  }
  return found;
}

/** 버튼 내용이 같은지(자리는 보지 않는다) */
export function sameFloats(a: readonly FloatSpot[], b: readonly FloatSpot[]): boolean {
  return (
    a.length === b.length &&
    a.every((f, i) => {
      const g = b[i];
      return f.key === g?.key && f.kind === g.kind && f.target === g.target;
    })
  );
}

/** 칸이 하나라도 다르면 false. 칸을 더해도 여기는 고칠 필요가 없다 */
export function sameStatus(a: SceneStatus, b: SceneStatus): boolean {
  let key: keyof SceneStatus;
  for (key in a) if (a[key] !== b[key]) return false;
  return true;
}

/**
 * 상호작용이 받아들여졌을 때 내 캐릭터가 하는 동작. 상호작용 정의에 주민 클립 칸이 없어 여기 한 곳에 둔다
 * (새 상호작용을 더하면 여기가 타입 오류로 알려 준다). 독점(산책·안기)과 무릎·낮잠은 상태가 이어지는 동안 이동 클립(walkWithCat·hold·sit·lie)이 대신한다.
 */
export const INTERACTION_CLIPS: Readonly<Record<InteractionId, ResidentClip | null>> = {
  giveBugeo: 'give',
  giveChuru: 'give',
  pat: 'pat',
  petHead: 'pet',
  scratchChin: 'pet',
  scratchBack: 'pet',
  scratchCrown: 'pet',
  rubLegs: 'pet',
  lapSit: null,
  napTogether: null,
  walk: null,
  hold: null,
};

const WAIL_BASE_MS = 6000;
const WAIL_JITTER_MS = 2000;
const WAIL_FADE_MS = 60_000;
const WAIL_MAX_STRETCH = 1.5;

/** 추격 울음 다음 간격: 처음 6~8초, 60초에 걸쳐 2.5배까지 늘어나 잦아든다(스펙 5.4) */
export function wailIntervalMs(elapsedMs: number, rand: () => number): number {
  const stretch = 1 + (Math.min(elapsedMs, WAIL_FADE_MS) / WAIL_FADE_MS) * WAIL_MAX_STRETCH;
  return (WAIL_BASE_MS + WAIL_JITTER_MS * rand()) * stretch;
}
