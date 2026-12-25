import {
  PORTAL_RADIUS,
  ROLL_GROWTH_PER_M,
  ROLL_MAX_RADIUS,
  SNOWMAN_MAX_BALLS,
  SNOWMAN_REACH_M,
  type MapDef,
  type Snowman,
  type Vec2,
} from '@psv/shared';
import { rayClear } from './pathfinding';
import type { SnowTarget } from './snowFight';
import { pathGuard } from './snowmanPaths';

/** 굴리던 사람과 놓은 덩이 겉면 사이(m) */
export const DROP_GAP_M = 0.5;
/** 포털·스폰·핫초코 자리 둘레에서 비워 두는 거리(m, 덩이 겉면까지) */
export const SNOWMAN_KEEP_CLEAR_M = PORTAL_RADIUS - 0.5;
/** 씅질이가 머무는 자리 둘레에서 비워 두는 거리(m, 덩이 겉면까지) */
export const CAT_SPOT_CLEAR_M = 1.2;
/** 윗단은 바로 아랫단의 이 배를 넘지 않는다 */
export const STACK_RATIO = 0.85;
const SNOWMAN_SPACING_M = 0.1;
const MIN_BALLS_TO_DECORATE = 2;

type Placed = Pick<Snowman, 'x' | 'z' | 'balls'>;

/** 걸은 만큼 커진 눈덩이 반지름 */
export function rolledRadius(radius: number, walkedM: number): number {
  return Math.min(ROLL_MAX_RADIUS, radius + walkedM * ROLL_GROWTH_PER_M);
}

/** 손이 닿는 덜 쌓인 눈사람 가운데 가장 가까운 것 */
export function stackTarget<T extends Placed>(
  map: MapDef,
  snowmen: Iterable<T>,
  at: Vec2,
): T | null {
  let best: { snowman: T; d: number } | null = null;
  for (const snowman of snowmen) {
    if (snowman.balls.length >= SNOWMAN_MAX_BALLS) continue;
    const d = Math.hypot(snowman.x - at.x, snowman.z - at.z);
    if (d > SNOWMAN_REACH_M || (best !== null && d >= best.d)) continue;
    // 벽 너머로는 손이 닿지 않는다
    if (rayClear(map, at.x, at.z, snowman.x, snowman.z)) best = { snowman, d };
  }
  return best?.snowman ?? null;
}

/** 쌓이는 덩이의 반지름: 아랫단보다 작게 줄인다 */
export function stackedRadius(balls: readonly number[], radius: number): number {
  return Math.min(radius, (balls.at(-1) ?? Infinity) * STACK_RATIO);
}

/** 꾸밀 수 있을 만큼 쌓았는지 */
export function canDecorate(balls: { readonly length: number }): boolean {
  return balls.length >= MIN_BALLS_TO_DECORATE;
}

/** 그 맵에 눈사람이 서도 되는 자리인지(막힌 칸·맵 밖·포털·스폰·핫초코 앞·따뜻한 자리·씅질이 자리가 아닌지) */
export function snowmanFits(map: MapDef, at: Vec2, radius: number): boolean {
  const s = map.cellSize;
  for (let cz = Math.floor((at.z - radius) / s); cz * s < at.z + radius; cz++)
    for (let cx = Math.floor((at.x - radius) / s); cx * s < at.x + radius; cx++) {
      if (map.blocked[cz]?.[cx] === '.') continue;
      const dx = Math.max(cx * s - at.x, 0, at.x - (cx + 1) * s);
      const dz = Math.max(cz * s - at.z, 0, at.z - (cz + 1) * s);
      if (Math.hypot(dx, dz) < radius) return false;
    }
  const clearOf = (spots: readonly Vec2[], gap: number) =>
    spots.every((p) => Math.hypot(p.x - at.x, p.z - at.z) >= radius + gap);
  const doors = [map.spawn, ...map.portals.map((p) => p.at)];
  if (map.treats) doors.push(map.treats.cocoa);
  return (
    clearOf(doors, SNOWMAN_KEEP_CLEAR_M) &&
    (map.snow?.warm ?? []).every((w) => clearOf([w.at], w.radius)) &&
    clearOf(Object.values(map.catSpots), CAT_SPOT_CLEAR_M)
  );
}

/** 굴리던 덩이를 놓을 자리: 바로 앞, 안 되면 그 둘레의 가까운 빈 곳. 길을 막는 자리는 고르지 않는다. 없으면 null */
export function dropSpot(
  map: MapDef,
  from: Vec2,
  ry: number,
  radius: number,
  snowmen: Iterable<Placed>,
): Vec2 | null {
  const others = [...snowmen];
  const keepsPaths = pathGuard(map, others);
  const ahead = (angle: number, extra: number): Vec2 => ({
    x: from.x + Math.sin(ry + angle) * (DROP_GAP_M + radius + extra),
    z: from.z + Math.cos(ry + angle) * (DROP_GAP_M + radius + extra),
  });
  const front = ahead(0, 0);
  const away = (p: Vec2) => Math.hypot(p.x - front.x, p.z - front.z);
  const spots = [0, 0.5, 1, 1.5].flatMap((extra) =>
    Array.from({ length: 12 }, (_, i) => ahead((i * Math.PI) / 6, extra)),
  );
  return (
    spots
      .sort((a, b) => away(a) - away(b))
      .find(
        (p) =>
          snowmanFits(map, p, radius) &&
          rayClear(map, from.x, from.z, p.x, p.z) &&
          others.every(
            (o) =>
              Math.hypot(o.x - p.x, o.z - p.z) >= radius + (o.balls[0] ?? 0) + SNOWMAN_SPACING_M,
          ) &&
          keepsPaths(p, radius),
      ) ?? null
  );
}

/** 눈덩이가 맞는 눈사람의 몸(단마다 하나). groundY는 선 자리의 땅 높이 */
export function snowmanTargets({ x, z, balls }: Placed, groundY: number): SnowTarget[] {
  let y0 = groundY;
  return balls.map((r) => {
    const target = { x, z, r, y0, y1: y0 + r * 2 };
    y0 = target.y1;
    return target;
  });
}
