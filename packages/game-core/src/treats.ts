import {
  COCOA_RADIUS,
  COCOA_SIPS,
  FIRE_RADIUS,
  ROAST_GOLDEN,
  ROAST_MS,
  type MapDef,
  type TreatKind,
  type Vec2,
} from '@psv/shared';

export type TreatSpots = NonNullable<MapDef['treats']>;
export type Roast = 'raw' | 'golden' | 'burnt';

export const ROAST_MAX = 100;

/** 구워진 정도(0~100)를 먹었을 때의 맛 */
export function roastOf(level: number): Roast {
  if (level < ROAST_GOLDEN.from) return 'raw';
  return level <= ROAST_GOLDEN.to ? 'golden' : 'burnt';
}

/** 불 곁에서 ms만큼 더 구운 정도. 새까매지면 멈춘다 */
export function roastAfter(level: number, ms: number): number {
  return Math.min(ROAST_MAX, level + (Math.max(0, ms) / ROAST_MS) * ROAST_MAX);
}

/** 막 받은 간식의 treatLevel(마시멜로는 구워진 정도, 핫초코는 남은 모금) */
export function freshTreat(kind: TreatKind): number {
  return kind === 'cocoa' ? COCOA_SIPS : 0;
}

/** 한 입 먹은 뒤의 treatLevel. 다 먹었으면 null */
export function afterBite(kind: TreatKind, level: number): number | null {
  return kind === 'cocoa' && level > 1 ? level - 1 : null;
}

const SPOTS = {
  marshmallow: { spot: 'fire', radius: FIRE_RADIUS },
  cocoa: { spot: 'cocoa', radius: COCOA_RADIUS },
} as const satisfies Record<TreatKind, { spot: keyof TreatSpots; radius: number }>;

/** 그 간식을 받거나 구울 수 있는 자리인지. slack = 늦게 닿는 위치를 봐주는 거리(m) */
export function treatInReach(spots: TreatSpots, kind: TreatKind, at: Vec2, slack = 0): boolean {
  const { spot, radius } = SPOTS[kind];
  return Math.hypot(spots[spot].x - at.x, spots[spot].z - at.z) <= radius + slack;
}

/** 여기서 받을 수 있는 간식 */
export function treatNear(spots: TreatSpots, at: Vec2): TreatKind | null {
  if (treatInReach(spots, 'marshmallow', at)) return 'marshmallow';
  return treatInReach(spots, 'cocoa', at) ? 'cocoa' : null;
}
