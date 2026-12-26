import {
  BufferAttribute,
  BufferGeometry,
  IcosahedronGeometry,
  MathUtils,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
  type PerspectiveCamera,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { NO_SHADOW_OPACITY } from '../noShadow';
import type { ResidentView } from '../avatars';
import { residentMaterial } from '../residentModel';

// 벽에 붙어 서도 묻히지 않게 아주 작게 줄여 눈 바로 앞에 둔다
const SCALE = 0.13;
const BALL_M = 0.13;
// 카메라 기준 손의 자리(m): 화면 아래
const REST = new Vector3(0, -0.082, -0.18);
/** 오른쪽 아래 버튼들은 화면 폭이 달라도 폭이 같으므로, 화면이 좁을수록 손을 가운데로 당긴다 */
const sideX = (aspect: number) => MathUtils.clamp(0.115 * (aspect - 1.64), 0.016, 0.07);
// 손에서 어깨 쪽(+y)이 화면 아래로 빠지며 조금 오른쪽, 내 쪽을 향한다
const TILT = new Quaternion().setFromUnitVectors(
  new Vector3(0, 1, 0),
  new Vector3(0.16, -0.8, 0.58).normalize(),
);
const THROW_MS = 260;

export interface HandView {
  readonly mesh: Mesh;
  /** 팔을 한 번 휘두른다 */
  swing(): void;
  /** 카메라 자리를 정한 뒤 매 프레임. holding = 쥔 눈덩이가 있다 */
  update(
    dtMs: number,
    shown: boolean,
    view: ResidentView,
    holding: boolean,
    camera: PerspectiveCamera,
  ): void;
  dispose(): void;
}

/** 팔 하나와 쥔 눈덩이를 합친 지오메트리. 손끝이 원점이고 눈덩이가 뒤에 온다. arm = 눈덩이 앞까지의 색인 수 */
function build(view: ResidentView): { geometry: BufferGeometry; arm: number } {
  const arm = view.armGeometry();
  arm.computeBoundingBox();
  const { min, max } = arm.boundingBox!;
  arm.translate(-(min.x + max.x) / 2, -min.y, -(min.z + max.z) / 2);
  const round = new IcosahedronGeometry(BALL_M, 1).translate(0, -BALL_M * 0.55, 0);
  const n = round.getAttribute('position').count;
  const ball = new BufferGeometry();
  ball.setAttribute('position', round.getAttribute('position'));
  ball.setAttribute('normal', round.getAttribute('normal'));
  ball.setAttribute('color', new BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  const count = arm.index!.count;
  ball.setIndex(Array.from({ length: n }, (_, i) => i));
  const geometry = mergeGeometries([arm, ball]);
  arm.dispose();
  round.dispose();
  return { geometry, arm: count };
}

/** 1인칭에서 화면 아래에 보이는 내 손과 눈덩이. 드로우콜 하나 */
export function createHandView(): HandView {
  const material = residentMaterial().clone();
  material.defines = { ...residentMaterial().defines };
  // 카메라 앞에 뜬 것이라 그림자를 드리우지 않는다
  material.opacity = NO_SHADOW_OPACITY;
  const mesh = new Mesh(new BufferGeometry(), material);
  mesh.name = 'HandView';
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.visible = false;
  const local = new Matrix4();
  const at = new Vector3();
  const size = new Vector3(SCALE, SCALE, SCALE);
  let worn: unknown = null;
  let armCount = 0;
  let swingMs = 0;

  return {
    mesh,
    swing() {
      swingMs = THROW_MS;
    },
    update(dtMs, shown, view, holding, camera) {
      swingMs = Math.max(0, swingMs - dtMs);
      mesh.visible = shown;
      if (!shown) return;
      if (worn !== view.wearing) {
        worn = view.wearing;
        const next = build(view);
        mesh.geometry.dispose();
        mesh.geometry = next.geometry;
        armCount = next.arm;
      }
      const t = 1 - swingMs / THROW_MS;
      // 앞으로 내질렀다가 아래로 내려가 새 눈덩이를 쥐고 올라온다
      const out = Math.sin(Math.min(1, t * 2.5) * Math.PI);
      const down = swingMs > 0 && t > 0.4 ? Math.sin(((t - 0.4) / 0.6) * Math.PI) : 0;
      at.set(
        sideX(camera.aspect) - out * 0.02,
        REST.y + out * 0.035 - down * 0.05,
        REST.z - out * 0.05,
      );
      camera.updateMatrixWorld();
      mesh.matrix.multiplyMatrices(camera.matrixWorld, local.compose(at, TILT, size));
      mesh.matrixWorldNeedsUpdate = true;
      const ball = holding && (swingMs === 0 || t > 0.7);
      mesh.geometry.setDrawRange(0, ball ? Infinity : armCount);
    },
    dispose() {
      mesh.geometry.dispose();
      material.dispose();
    },
  };
}
