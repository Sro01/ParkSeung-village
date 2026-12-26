/** 눈덩이 중력(m/s²). 실제보다 약하게 해 폰에서도 포물선이 눈에 보인다 */
export const SNOWBALL_GRAVITY = 12;
export const SNOWBALL_SPEED = 15;
/** 손을 떠나는 높이와 몸 앞으로 나온 거리(m) */
export const SNOWBALL_HAND_Y = 1.35;
export const SNOWBALL_HAND_AHEAD = 0.45;
/** lift 1에 해당하는 위쪽 각도, -1에 해당하는 아래쪽 각도(라디안) */
export const SNOWBALL_MAX_PITCH = 0.75;

export interface SnowballPath {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

/** 선 자리(지면 높이 y)·방향·올려(내려) 던지는 정도(-1~1)로 날아가는 길을 정해 out에 쓴다. 빠르기는 늘 같다 */
export function throwPath(
  from: { x: number; y: number; z: number },
  ry: number,
  lift: number,
  out: SnowballPath = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 },
): SnowballPath {
  const pitch = lift * SNOWBALL_MAX_PITCH;
  const flat = Math.cos(pitch) * SNOWBALL_SPEED;
  const sin = Math.sin(ry);
  const cos = Math.cos(ry);
  out.x = from.x + sin * SNOWBALL_HAND_AHEAD;
  out.y = from.y + SNOWBALL_HAND_Y;
  out.z = from.z + cos * SNOWBALL_HAND_AHEAD;
  out.vx = sin * flat;
  out.vy = Math.sin(pitch) * SNOWBALL_SPEED;
  out.vz = cos * flat;
  return out;
}

/** 던진 지 t초 뒤의 위치. 서버 판정과 클라이언트 그림이 같은 식을 쓴다 */
export function snowballAt<T extends { x: number; y: number; z: number }>(
  path: SnowballPath,
  t: number,
  out: T,
): T {
  out.x = path.x + path.vx * t;
  out.y = path.y + path.vy * t - (SNOWBALL_GRAVITY * t * t) / 2;
  out.z = path.z + path.vz * t;
  return out;
}
