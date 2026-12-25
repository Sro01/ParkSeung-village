import {
  Color,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  Vector3,
  type Object3D,
} from 'three';
import { NO_SHADOW_OPACITY } from '../noShadow';
import type { ResidentView } from '../avatars';

const SNOW = new Color('#ffffff');
const COAL = new Color('#2a2d38');
const TWIG = new Color('#6b4a30');

interface Lump {
  readonly matrix: Matrix4;
  readonly color: Color;
}

type Vec3 = readonly [number, number, number];
const lump = (color: Color, at: Vec3, [x, y, z]: Vec3, tilt = 0): Lump => ({
  matrix: new Matrix4()
    .makeRotationZ(tilt)
    .scale(new Vector3(x, y, z))
    .setPosition(...at),
  color,
});

/** 한 방: 가슴과 어깨에 붙은 눈(몸통 뼈 기준) */
const CHEST = [
  lump(SNOW, [0.07, 0.28, 0.15], [0.13, 0.11, 0.07]),
  lump(SNOW, [-0.2, 0.44, 0], [0.11, 0.07, 0.1]),
  lump(SNOW, [0.06, 0.32, -0.15], [0.1, 0.08, 0.05]),
];
/** 두 방: 머리 위와 볼에도(머리 뼈 기준) */
const HEAD = [
  lump(SNOW, [0, 0.42, 0], [0.22, 0.1, 0.22]),
  lump(SNOW, [0.15, 0.4, 0.1], [0.09, 0.09, 0.09]),
];
/** 세 방: 머리만 내놓은 눈사람(발치 기준) */
const SHELL = [
  lump(SNOW, [0, 0.47, 0], [0.56, 0.56, 0.56]),
  lump(SNOW, [0, 1.02, 0], [0.42, 0.42, 0.42]),
  lump(COAL, [0, 1.12, 0.41], [0.04, 0.04, 0.04]),
  lump(COAL, [0, 0.97, 0.42], [0.04, 0.04, 0.04]),
  lump(TWIG, [0.55, 0.95, 0], [0.025, 0.26, 0.025], -1.1),
  lump(TWIG, [-0.55, 0.95, 0], [0.025, 0.26, 0.025], 1.1),
];

const RESIDENTS = 24;
const CAPACITY = RESIDENTS * (SHELL.length + HEAD.length);

export interface BodySnow {
  readonly mesh: InstancedMesh;
  begin(): void;
  /** 그 주민의 몸에 쌓인 눈(0~3)과 눈사람 껍데기를 이번 프레임의 자세에 붙인다 */
  add(view: ResidentView, snowed: number, frozen: boolean): void;
  end(): void;
  dispose(): void;
}

/** 주민들 몸에 붙은 눈. 알갱이 하나를 늘이고 칠해 모두 드로우콜 하나로 그린다 */
export function createBodySnow(): BodySnow {
  // 몸이 이미 그림자를 드리운다
  const material = new MeshLambertMaterial({ opacity: NO_SHADOW_OPACITY });
  const mesh = new InstancedMesh(new IcosahedronGeometry(1, 1), material, CAPACITY);
  // 색 버퍼는 첫 셰이더를 컴파일하기 전에 있어야 한다
  mesh.setColorAt(0, SNOW);
  mesh.name = 'BodySnow';
  mesh.frustumCulled = false;
  mesh.visible = false;
  const m = new Matrix4();
  let n = 0;

  const stick = (on: Object3D, lumps: readonly Lump[]) => {
    on.updateWorldMatrix(true, false);
    for (const { matrix, color } of lumps) {
      if (n >= CAPACITY) return;
      mesh.setMatrixAt(n, m.multiplyMatrices(on.matrixWorld, matrix));
      mesh.setColorAt(n++, color);
    }
  };

  return {
    mesh,
    begin() {
      n = 0;
    },
    add(view, snowed, frozen) {
      if (!view.root.visible) return;
      if (frozen) stick(view.root, SHELL);
      else if (snowed >= 1) stick(view.bone('B_Spine') ?? view.root, CHEST);
      if (snowed >= 2) stick(view.bone('B_Head') ?? view.root, HEAD);
    },
    end() {
      mesh.count = n;
      mesh.visible = n > 0;
      if (n === 0) return;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
    dispose() {
      mesh.geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
