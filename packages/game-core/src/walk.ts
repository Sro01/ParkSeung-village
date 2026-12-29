import { isWalkable, type Vec2, type WalkGrid } from '@psv/shared';

/** 주민 몸 반지름(m). 서버는 점으로 검사하므로 이만큼 넉넉히 막으면 서버가 거부할 이동이 없다 */
export const PLAYER_RADIUS = 0.25;
// 한 번에 이보다 길게 옮기지 않는다(얇은 막힌 칸을 건너뛰지 않게)
const MAX_SUBSTEP = 0.2;

/** 몸의 네 모서리가 모두 통행 칸이면 설 수 있다 */
export function canStand(map: WalkGrid, x: number, z: number): boolean {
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
export function moveBody(map: WalkGrid, from: Vec2, step: Vec2, out: Vec2): Vec2 {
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
  map: WalkGrid,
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
