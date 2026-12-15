import { GROUND_BUGEO_RESPAWN_MS, groundHeight, type MapDef, type Vec2 } from '@psv/shared';
import {
  ConeGeometry,
  DynamicDrawUsage,
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** 이만큼 가까이 지나가면 저절로 줍는다(m) */
export const GROUND_BUGEO_PICK_RADIUS = 1.2;

/** 땅의 북어(플레이어마다 따로, 서버 동기화 없음). 지나가면 줍고 일정 시간 뒤 다시 생긴다 */
export interface GroundBugeoField {
  readonly present: readonly boolean[];
  /** 이번에 주운 개수 */
  update(nowMs: number, me: Vec2): number;
}

export function createGroundBugeoField(
  spots: readonly Vec2[],
  respawnMs = GROUND_BUGEO_RESPAWN_MS,
): GroundBugeoField {
  const present = spots.map(() => true);
  const respawnAt = spots.map(() => 0);
  return {
    present,
    update(nowMs, me) {
      let picked = 0;
      for (let i = 0; i < spots.length; i++) {
        const spot = spots[i];
        if (!spot) continue;
        if (!present[i] && nowMs >= (respawnAt[i] ?? 0)) present[i] = true;
        if (!present[i]) continue;
        if (Math.hypot(spot.x - me.x, spot.z - me.z) > GROUND_BUGEO_PICK_RADIUS) continue;
        present[i] = false;
        respawnAt[i] = nowMs + respawnMs;
        picked += 1;
      }
      return picked;
    },
  };
}

/** 마른 북어 한 마리: 길쭉한 몸통 + 꼬리(소품 glb 없이 기본 도형 두 개를 합친다) */
function bugeoGeometry() {
  const body = new SphereGeometry(0.16, 10, 6).scale(2.6, 0.45, 0.9);
  const tail = new ConeGeometry(0.15, 0.24, 4)
    .rotateZ(Math.PI / 2)
    .scale(1, 0.4, 1)
    .translate(0.51, 0, 0);
  const merged = mergeGeometries([body.toNonIndexed(), tail.toNonIndexed()]);
  body.dispose();
  tail.dispose();
  return merged;
}

const HOVER = 0.35;
const BOB = 0.06;
const SPIN_PER_MS = 0.0015;

/** 맵의 땅 북어 자리 전부를 InstancedMesh 하나로 그린다(주운 자리는 크기 0) */
export function createGroundBugeoView(map: MapDef) {
  const spots = map.groundBugeoSpots;
  const mesh = new InstancedMesh(
    bugeoGeometry(),
    new MeshLambertMaterial({ color: '#d9b77a', emissive: '#5a3a10', emissiveIntensity: 0.35 }),
    Math.max(1, spots.length),
  );
  mesh.name = 'GroundBugeo';
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.count = spots.length;
  const bases = spots.map((s) => groundHeight(map, s) + HOVER);
  const m = new Matrix4();
  const q = new Quaternion();
  const p = new Vector3();
  const one = new Vector3(1, 1, 1);
  const zero = new Vector3(0, 0, 0);
  const up = new Vector3(0, 1, 0);
  let t = 0;

  return {
    root: mesh,
    /** 매 프레임: 놓인 것은 둥실 돌고, 주운 것은 숨긴다 */
    update(dtMs: number, present: readonly boolean[]) {
      t += dtMs;
      for (let i = 0; i < spots.length; i++) {
        const s = spots[i];
        if (!s) continue;
        p.set(s.x, (bases[i] ?? HOVER) + Math.sin(t / 400 + i) * BOB, s.z);
        q.setFromAxisAngle(up, t * SPIN_PER_MS + i);
        m.compose(p, q, present[i] ? one : zero);
        mesh.setMatrixAt(i, m);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
