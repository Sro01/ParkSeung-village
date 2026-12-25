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
