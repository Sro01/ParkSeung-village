import type { Vec2 } from '@psv/shared';
import {
  SNOWBALL_GRAVITY,
  SNOWBALL_HAND_AHEAD,
  SNOWBALL_HAND_Y,
  SNOWBALL_MAX_PITCH,
  SNOWBALL_SPEED,
  throwPath,
  type SnowballPath,
} from './snow';
import { SNOW_BODY_RADIUS } from './snowFight';

/** 화면 앞쪽에서 이만큼(라디안) 안에 있는 사람만 겨눈다. 카메라가 등 뒤에 있어 가까운 사람은 비스듬해도 화면에 보인다 */
export const AIM_HALF_ANGLE = (50 * Math.PI) / 180;
export const AIM_RANGE_M = 14;
/** 겨눌 사람이 없을 때 올려 던지는 정도(약 14m 날아간다) */
export const FREE_LIFT = 0.28;
/** 끌어서 겨눌 때 떨어뜨릴 수 있는 가장 가까운 곳과 먼 곳(몸에서 m) */
export const DRAG_NEAR_M = 2;
export const DRAG_FAR_M = 16;
// 이미 겨눈 사람은 조금 불리해져도 놓지 않는다: 점수(0~2)와 각도(라디안), 거리(m)의 덤
const KEEP_SCORE = 0.25;
const KEEP_ANGLE = 0.14;
const KEEP_RANGE_M = 1;
// 가슴을 노린다
const AIM_Y = 1.1;
/** 1인칭 조준점이 닿는 곳을 찾는 거리. 가장 멀리 던져도 이보다 못 간다 */
export const SIGHT_RANGE_M = 24;
/** 1인칭에서 조준점과 이만큼(라디안) 안에 있는 사람 쪽으로 끌어당긴다. 엄지로는 한 점에 맞추기 어렵다 */
export const LOOK_PULL = (9 * Math.PI) / 180;
const KEEP_LOOK = (2.5 * Math.PI) / 180;
// 끌어당길 때도 본 높이를 따르되, 비스듬히 떨어져 머리 위나 발밑으로 새지 않는 몸 안쪽으로 맞춘다
const LOOK_LOW_Y = 0.4;
const LOOK_HIGH_Y = 1.4;
// 급히 방향을 바꾸는 사람을 크게 빗나가지 않게 앞질러 겨누는 거리를 막는다
const MAX_LEAD_M = 2.5;
// 화면의 다른 사람은 서버보다 조금 늦게 보인다
const VIEW_LAG_SEC = 0.12;

export interface AimTarget extends Vec2 {
  /** 선 자리의 땅 높이 */
  y: number;
  /** 움직이는 속도(m/s) */
  vx: number;
  vz: number;
}

export interface Aim<T> {
  target: T | null;
  ry: number;
  lift: number;
}

/** 손에서 수평 d, 위로 h 떨어진 점을 지나는 낮은 쪽 각도. 닿지 않으면 null */
function pitchTo(d: number, h: number): number | null {
  const v2 = SNOWBALL_SPEED ** 2;
  const root = v2 * v2 - SNOWBALL_GRAVITY * (SNOWBALL_GRAVITY * d * d + 2 * h * v2);
  return root < 0 ? null : Math.atan((v2 - Math.sqrt(root)) / (SNOWBALL_GRAVITY * d));
}

const liftOf = (pitch: number) => Math.min(1, Math.max(-1, pitch / SNOWBALL_MAX_PITCH));

/** 끈 세기(0~1)만큼 떨어진 평평한 땅에 닿는 올림 */
export function dragLift(power: number): number {
  const d = DRAG_NEAR_M + (DRAG_FAR_M - DRAG_NEAR_M) * Math.min(1, Math.max(0, power));
  return liftOf(pitchTo(d - SNOWBALL_HAND_AHEAD, -SNOWBALL_HAND_Y) ?? SNOWBALL_MAX_PITCH);
}

function solve(
  from: { x: number; y: number; z: number },
  target: AimTarget,
  aimY = AIM_Y,
): { ry: number; lift: number; t: number } | null {
  let x = target.x;
  let z = target.z;
  let found: { ry: number; lift: number; t: number } | null = null;
  // 날아가는 동안 움직일 곳을 겨누면 거리가 달라지므로 한 번 더 맞춘다
  for (let pass = 0; pass < 3; pass++) {
    const reach = Math.max(0.1, Math.hypot(x - from.x, z - from.z) - SNOWBALL_HAND_AHEAD);
    const pitch = pitchTo(reach, target.y + aimY - from.y - SNOWBALL_HAND_Y);
    if (pitch === null) return found;
    const lift = liftOf(pitch);
    const t = reach / (Math.cos(lift * SNOWBALL_MAX_PITCH) * SNOWBALL_SPEED);
    found = { ry: Math.atan2(x - from.x, z - from.z), lift, t };
    const ahead = t + VIEW_LAG_SEC;
    const lead = Math.hypot(target.vx, target.vz) * ahead;
    const k = lead > MAX_LEAD_M ? MAX_LEAD_M / lead : 1;
    x = target.x + target.vx * ahead * k;
    z = target.z + target.vz * ahead * k;
  }
  return found;
}

/**
 * 조준 도움: ry 앞에서 가장 알맞은(정면에 가깝고 가까운) 사람을 맞히는 방향과 올림.
 * clear = 그 길로 t초 동안 벽에 막히지 않고 날아가는지. 겨눌 사람이 없으면 ry 쪽으로 던진다.
 * held = 방금까지 겨누던 사람. 비슷하면 바꾸지 않아 표시가 둘 사이를 오가지 않는다
 */
export function aimSnowball<T extends AimTarget>(
  from: { x: number; y: number; z: number },
  ry: number,
  targets: Iterable<T>,
  clear: (path: SnowballPath, t: number) => boolean,
  held: T | null = null,
): Aim<T> {
  let best: { aim: Aim<T>; score: number } | null = null;
  for (const target of targets) {
    const dx = target.x - from.x;
    const dz = target.z - from.z;
    const d = Math.hypot(dx, dz);
    const keep = target === held ? 1 : 0;
    if (d > AIM_RANGE_M + keep * KEEP_RANGE_M || d < 1e-3) continue;
    const turn = Math.atan2(dx, dz) - ry;
    const off = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
    if (off > AIM_HALF_ANGLE + keep * KEEP_ANGLE) continue;
    const score = off / AIM_HALF_ANGLE + d / AIM_RANGE_M - keep * KEEP_SCORE;
    if (best && score >= best.score) continue;
    const shot = solve(from, target);
    if (!shot || !clear(throwPath(from, shot.ry, shot.lift), shot.t)) continue;
    best = { aim: { target, ry: shot.ry, lift: shot.lift }, score };
  }
  return best?.aim ?? { target: null, ry, lift: FREE_LIFT };
}

interface Point {
  x: number;
  y: number;
  z: number;
}

/** 본 곳(point)에 떨어지는 만큼 올려 던지는 방향과 올림. 닿지 않을 만큼 멀면 가장 멀리 던진다 */
export function aimAtPoint(from: Point, point: Point): { ry: number; lift: number } {
  const dx = point.x - from.x;
  const dz = point.z - from.z;
  const reach = Math.max(0.1, Math.hypot(dx, dz) - SNOWBALL_HAND_AHEAD);
  const pitch = pitchTo(reach, point.y - from.y - SNOWBALL_HAND_Y) ?? SNOWBALL_MAX_PITCH;
  return { ry: Math.atan2(dx, dz), lift: liftOf(pitch) };
}

/**
 * 1인칭 조준 도움: eye에서 본 방향 look(길이 1)에 가장 가까운 사람을 맞히는 방향과 올림. 곁에 아무도 없으면 null.
 * clear와 held는 aimSnowball과 같다
 */
export function aimLook<T extends AimTarget>(
  from: Point,
  eye: Point,
  look: Point,
  targets: Iterable<T>,
  clear: (path: SnowballPath, t: number) => boolean,
  held: T | null = null,
): Aim<T> | null {
  let best: { aim: Aim<T>; score: number } | null = null;
  const flat = Math.max(1e-3, Math.hypot(look.x, look.z));
  for (const target of targets) {
    const dx = target.x - eye.x;
    const dz = target.z - eye.z;
    const d = Math.hypot(dx, dz);
    const keep = target === held ? 1 : 0;
    if (d > AIM_RANGE_M + keep * KEEP_RANGE_M || d < 1e-3) continue;
    const seen = eye.y + (look.y / flat) * d - target.y;
    const aimY = Math.min(LOOK_HIGH_Y, Math.max(LOOK_LOW_Y, seen));
    const dy = target.y + aimY - eye.y;
    const far = Math.hypot(d, dy);
    const off = Math.acos(
      Math.min(1, Math.max(-1, (dx * look.x + dy * look.y + dz * look.z) / far)),
    );
    // 바로 앞의 사람은 몸 폭이 그보다 넓다
    const width = Math.asin(Math.min(1, SNOW_BODY_RADIUS / far));
    if (off > Math.max(LOOK_PULL, width) + keep * KEEP_LOOK) continue;
    const score = off - keep * KEEP_LOOK;
    if (best && score >= best.score) continue;
    const shot = solve(from, target, aimY);
    if (!shot || !clear(throwPath(from, shot.ry, shot.lift), shot.t)) continue;
    best = { aim: { target, ry: shot.ry, lift: shot.lift }, score };
  }
  return best?.aim ?? null;
}
