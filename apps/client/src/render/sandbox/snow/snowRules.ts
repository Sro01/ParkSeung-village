import {
  SNOWBALL_MAX,
  SNOWBALL_REFILL_MS,
  SNOWMAN_REACH_M,
  type Snowman,
  type Vec2,
} from '@psv/shared';
import { PLAYER_RADIUS, wrapAngle } from '../sandboxRules';

// 서버의 토큰 버킷보다 살짝 늦게 채워, 화면에서 던졌는데 서버가 버리는 일이 없게 한다
export const REFILL_MS = SNOWBALL_REFILL_MS + 50;

/** 손에 쥔 눈덩이. 저절로 채워진다 */
export interface SnowPouch {
  readonly count: number;
  /** 다음 눈덩이가 채워지는 시각. 다 찼으면 null */
  readonly refillAt: number | null;
}

export const FULL_POUCH: SnowPouch = { count: SNOWBALL_MAX, refillAt: null };

/** 지난 시간만큼 채운다. 바뀐 것이 없으면 받은 것을 그대로 돌려준다 */
export function refillPouch(pouch: SnowPouch, nowMs: number): SnowPouch {
  let { count, refillAt } = pouch;
  if (refillAt === null || nowMs < refillAt) return pouch;
  while (refillAt !== null && nowMs >= refillAt) {
    count += 1;
    refillAt = count < SNOWBALL_MAX ? refillAt + REFILL_MS : null;
  }
  return { count, refillAt };
}

/** 하나를 꺼낸다. 없으면 null */
export function takeSnowball(pouch: SnowPouch, nowMs: number): SnowPouch | null {
  if (pouch.count === 0) return null;
  return { count: pouch.count - 1, refillAt: pouch.refillAt ?? nowMs + REFILL_MS };
}

/** 이만큼(px) 끌어야 겨누기 시작한다. 되돌아와 이 안에서 떼면 던지지 않는다 */
export const DRAG_START_PX = 14;
/** 이만큼 끌면 가장 멀리 던진다. 버튼에서 화면 아래 끝까지의 거리라 뒤로도 끝까지 던질 수 있다 */
const DRAG_FULL_PX = 72;

/** 던지기 버튼을 누른 채 끈 방향(화면 오른쪽 +x, 아래 +y, 길이 1)과 세기(0~1) */
export interface SnowDrag {
  x: number;
  y: number;
  power: number;
}

/** 누른 곳에서 끈 거리(px) → 겨눔. 아직(또는 되돌아와) 버튼 가운데면 null */
export function snowDrag(dx: number, dy: number): SnowDrag | null {
  const px = Math.hypot(dx, dy);
  if (px <= DRAG_START_PX) return null;
  const power = Math.min(1, (px - DRAG_START_PX) / (DRAG_FULL_PX - DRAG_START_PX));
  return { x: dx / px, y: dy / px, power };
}

/** 눈을 만질 내 손의 사정 */
export interface SnowHands {
  /** 앉거나 얼거나 씅질이를 데리고 있거나 연출 중이 아니다 */
  free: boolean;
  chased: boolean;
  /** 굴리는 덩이의 반지름. 0이면 굴리지 않는다 */
  roll: number;
  /** 손에 든 간식(TreatKind). 빈손이면 '' */
  treat: string;
  /** 따뜻한 자리라 눈이 녹는다 */
  warm: boolean;
}

export const canAimSnow = ({ free, roll, treat }: SnowHands) => free && roll === 0 && treat === '';
export const canThrowSnow = (hands: SnowHands) => canAimSnow(hands) && !hands.warm;
/** 핫초코는 굴리기 시작하면 서버가 치워 준다. 굽던 마시멜로는 버리지 않게 막는다 */
export const canRollSnow = ({ free, chased, treat }: SnowHands) =>
  free && !chased && treat !== 'marshmallow';

// 60fps로 빙판을 달려도(0.16m) 한 번에 끝난다
const BLOCK_STEP_M = 0.2;

/** 몸이 눈사람 겉면에서 떨어져야 하는 거리(m). 둥근 덩이라 발치는 조금 파고들어도 된다 */
const bodyGap = (snowman: Snowman) => (snowman.balls[0] ?? 0) * 0.9 + PLAYER_RADIUS;

/**
 * 눈사람을 뚫지 않게 이번 걸음(next)을 겉면으로 밀어낸다. 이미 겹쳐 있으면(누가 내 자리에 놓았으면)
 * 더 파고드는 것만 막으므로 바깥으로는 늘 걸어 나올 수 있다. 밀려난 곳에 못 서면 제자리에 선다
 */
export function blockBySnowmen(
  from: Vec2,
  next: Vec2,
  snowmen: readonly Snowman[],
  stands: (x: number, z: number) => boolean,
): void {
  const stepX = next.x - from.x;
  const stepZ = next.z - from.z;
  const parts = Math.ceil(Math.hypot(stepX, stepZ) / BLOCK_STEP_M);
  if (parts <= 1 || snowmen.length === 0) {
    blockStep(from, next, snowmen, stands);
    return;
  }
  // 프레임이 느리면 한 걸음이 작은 눈사람보다 길다. 나눠 걸어야 건너편으로 넘어가지 않는다
  const at = { x: from.x, z: from.z };
  let pushed = false;
  for (let i = 0; i < parts; i++) {
    const x = at.x + stepX / parts;
    const z = at.z + stepZ / parts;
    next.x = x;
    next.z = z;
    blockStep(at, next, snowmen, stands);
    pushed ||= next.x !== x || next.z !== z;
    // 밀려난 뒤의 길은 벽을 아직 보지 않았다
    if (pushed && !stands(next.x, next.z)) break;
    at.x = next.x;
    at.z = next.z;
  }
  next.x = at.x;
  next.z = at.z;
}

function blockStep(
  from: Vec2,
  next: Vec2,
  snowmen: readonly Snowman[],
  stands: (x: number, z: number) => boolean,
): void {
  for (const snowman of snowmen) {
    const dx = next.x - snowman.x;
    const dz = next.z - snowman.z;
    const d = Math.hypot(dx, dz);
    const before = Math.hypot(from.x - snowman.x, from.z - snowman.z);
    const gap = Math.min(bodyGap(snowman), before);
    if (d >= gap) continue;
    const k = d > 1e-4 ? gap / d : 0;
    const x = snowman.x + dx * k;
    const z = snowman.z + dz * k;
    if (k > 0 && stands(x, z)) {
      next.x = x;
      next.z = z;
    } else {
      next.x = from.x;
      next.z = from.z;
    }
  }
}

// 내 캐릭터가 눈사람 얼굴을 가리지 않게 벌리는 각도
const VIEW_GAP = 0.7;

/** 꾸밀 때 눈사람의 앞면이 보이는 카메라 방향. 앞에 선 내 캐릭터는 옆으로 비켜 본다 */
export function decorateYaw(snowman: Snowman, me: Vec2): number {
  const side = wrapAngle(Math.atan2(me.x - snowman.x, me.z - snowman.z) - snowman.ry);
  const dodge = Math.max(0, VIEW_GAP - Math.abs(side));
  return snowman.ry + (side > 0 ? -dodge : dodge);
}

/** 손이 닿는 눈사람 가운데 fits인 가장 가까운 것 */
export function snowmanNear(
  me: Vec2,
  snowmen: readonly Snowman[],
  fits: (snowman: Snowman) => boolean,
  reach = SNOWMAN_REACH_M,
): Snowman | null {
  let best: Snowman | null = null;
  let bestD = reach;
  for (const snowman of snowmen) {
    const d = Math.hypot(snowman.x - me.x, snowman.z - me.z);
    if (d > bestD || !fits(snowman)) continue;
    best = snowman;
    bestD = d;
  }
  return best;
}
