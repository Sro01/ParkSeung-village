import type { Matrix4 } from 'three';
import { Ray, Vector3, type Box3, type BufferGeometry } from 'three';

interface Point {
  x: number;
  y: number;
  z: number;
}

/** 시선을 막는 메시 하나. 실제 면으로 잰다 */
export interface Blocker {
  readonly box: Box3;
  readonly triangles: Float32Array;
  readonly toLocal: Matrix4;
}

const trianglesOf = new WeakMap<BufferGeometry, Float32Array>();

function readTriangles(geometry: BufferGeometry): Float32Array {
  const cached = trianglesOf.get(geometry);
  if (cached) return cached;
  const pos = geometry.getAttribute('position');
  const { index } = geometry;
  const count = index ? index.count : pos.count;
  const out = new Float32Array(count * 3);
  const p = new Vector3();
  for (let i = 0; i < count; i++)
    p.fromBufferAttribute(pos, index ? index.getX(i) : i).toArray(out, i * 3);
  trianglesOf.set(geometry, out);
  return out;
}

/** world = 메시의 월드 변환(움직이지 않는다) */
export function createBlocker(geometry: BufferGeometry, world: Matrix4): Blocker {
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  if (!box) throw new Error('지오메트리에 좌표가 없다');
  return {
    box: box.clone(),
    triangles: readTriangles(geometry),
    toLocal: world.clone().invert(),
  };
}

export interface SightLine {
  /** 카메라 자리에서 point까지 막는 것이 하나라도 있는지 */
  blocked(eye: Vector3, point: Vector3, blockers: readonly Blocker[]): boolean;
}

export function createSightLine(): SightLine {
  const ray = new Ray();
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const hit = new Vector3();

  const crosses = (eye: Vector3, point: Vector3, { box, triangles, toLocal }: Blocker): boolean => {
    ray.origin.copy(eye).applyMatrix4(toLocal);
    ray.direction.copy(point).applyMatrix4(toLocal).sub(ray.origin);
    const length = ray.direction.length();
    ray.direction.normalize();
    if (!ray.intersectsBox(box)) return false;
    for (let i = 0; i < triangles.length; i += 9) {
      a.fromArray(triangles, i);
      b.fromArray(triangles, i + 3);
      c.fromArray(triangles, i + 6);
      // 양면으로 본다: 카메라가 집 안에 들어가도 벽 안쪽 면이 가린 것으로 잡힌다
      if (ray.intersectTriangle(a, b, c, false, hit) && hit.distanceTo(ray.origin) < length)
        return true;
    }
    return false;
  };

  return {
    blocked(eye, point, blockers) {
      // 초당 수만 번 도는 곳이라 콜백을 새로 만들지 않는다
      for (const blocker of blockers) if (crosses(eye, point, blocker)) return true;
      return false;
    },
  };
}

// 머리·가슴·허리·정강이 높이마다 왼쪽·가운데·오른쪽. 몸 반지름(0.25)보다 조금 좁다
const BODY_ROWS = [1.55, 1.2, 0.8, 0.4] as const;
const BODY_COLUMNS = [-0.2, 0, 0.2] as const;
// 머리 바로 위. 이름표가 뜨고 앞길이 보이는 곳이다
export const HEADROOM_ROWS = [3, 2.3] as const;
/** 씅질이의 몸. 사람보다 낮고 길다. 점 수는 사람과 같다 */
export const CAT_ROWS = [0.7, 0.5, 0.3, 0.1] as const;
export const CAT_COLUMNS = [-0.4, 0, 0.4] as const;
export const BODY_POINTS = BODY_ROWS.length * BODY_COLUMNS.length;

export interface BodySight {
  /** 카메라에서 캐릭터(feet = 발밑)의 몸 곳곳으로 가는 시선을 잡는다 */
  aim(eye: Point, feet: Point): void;
  /** 가려진 몸의 점 수. limit에 닿으면 그만 센다 */
  hiddenBy(blockers: readonly Blocker[], limit?: number): number;
}

export function createBodySight(
  rows: readonly number[] = BODY_ROWS,
  columns: readonly number[] = BODY_COLUMNS,
): BodySight {
  const eye = new Vector3();
  const points = Array.from({ length: rows.length * columns.length }, () => new Vector3());
  const line = createSightLine();

  return {
    aim(from, feet) {
      eye.set(from.x, from.y, from.z);
      const dx = feet.x - from.x;
      const dz = feet.z - from.z;
      const flat = Math.hypot(dx, dz);
      const sx = flat > 1e-6 ? dz / flat : 0;
      const sz = flat > 1e-6 ? -dx / flat : 0;
      let i = 0;
      for (const y of rows)
        for (const side of columns)
          points[i++]?.set(feet.x + sx * side, feet.y + y, feet.z + sz * side);
    },
    hiddenBy(blockers, limit = points.length) {
      let hidden = 0;
      for (const p of points) {
        if (line.blocked(eye, p, blockers)) hidden++;
        if (hidden >= limit) break;
      }
      return hidden;
    },
  };
}
