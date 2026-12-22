import { Quaternion, Vector3, type Object3D } from 'three';

/**
 * 야구식 슬라이딩: 엉덩이를 땅에 대고 뒤로 누워 한 다리는 쭉, 한 다리는 접고, 한 손은 땅을 짚고 한 손은 든다.
 * 다 누운 높이는 모자까지 최고 1.02m(현수막 아래 1.15m).
 * 클립 없이 뼈를 직접 돌린다. 각도는 주민 기준(+z 앞)으로 뼈가 뻗는 방향이고, 0이면 위·90이면 앞이다.
 */
const TORSO = -68;
const HEAD = -58;
const STRAIGHT_LEG = 92;
const BENT_THIGH = 50;
const BENT_SHIN = 128;
const PROP_ARM = new Vector3(-0.35, -0.6, -0.7);
const RAISED_ARM = new Vector3(0.75, 0.6, 0.3);

/** 서 있을 때 엉덩이 높이 0.78m → 땅에 앉은 높이 0.22m */
const DROP = 0.56;
/** 뒤에서 내려다보는 카메라에 몸통과 다리가 겹치지 않게 비스듬히 튼다 */
export const SLIDE_YAW = 0.85;
/** 튼 몸의 한가운데가 서 있던 자리에 오게 옮기는 양(m) */
export const SLIDE_SHIFT = { x: -0.15, z: -0.2 } as const;

const X = new Vector3(1, 0, 0);
const UP = new Vector3(0, 1, 0);
const pitch = (deg: number) => new Quaternion().setFromAxisAngle(X, (deg * Math.PI) / 180);
const along = (dir: Vector3) => new Quaternion().setFromUnitVectors(UP, dir.clone().normalize());

/** 뼈마다 주민 기준 방향과 부모 뼈(부모도 여기서 돌리는 뼈일 때만) */
const POSE: readonly { bone: string; parent?: string; to: Quaternion }[] = [
  { bone: 'B_Hips', to: pitch(TORSO) },
  { bone: 'B_Spine', parent: 'B_Hips', to: pitch(TORSO) },
  { bone: 'B_Head', parent: 'B_Spine', to: pitch(HEAD) },
  { bone: 'B_LegL', parent: 'B_Hips', to: pitch(STRAIGHT_LEG) },
  { bone: 'B_ShinL', parent: 'B_LegL', to: pitch(STRAIGHT_LEG) },
  { bone: 'B_LegR', parent: 'B_Hips', to: pitch(BENT_THIGH) },
  { bone: 'B_ShinR', parent: 'B_LegR', to: pitch(BENT_SHIN) },
  { bone: 'B_ArmR', parent: 'B_Spine', to: along(PROP_ARM) },
  { bone: 'B_ForeArmR', parent: 'B_ArmR', to: along(PROP_ARM) },
  { bone: 'B_ArmL', parent: 'B_Spine', to: along(RAISED_ARM) },
  { bone: 'B_ForeArmL', parent: 'B_ArmL', to: along(RAISED_ARM) },
];

export interface SlidePose {
  /** 애니메이션 갱신 앞에서: 지난 프레임에 덮어쓴 뼈를 클립 값으로 되돌린다 */
  release(): void;
  /** 애니메이션 갱신 뒤에서: k(0~1)만큼 슬라이딩 자세로 섞는다. 돌려주는 값은 몸을 내릴 높이(m) */
  apply(k: number): number;
}

export function createSlidePose(root: Object3D): SlidePose {
  const joints = POSE.flatMap(({ bone, parent, to }) => {
    const node = root.getObjectByName(bone);
    const from = POSE.find((p) => p.bone === parent);
    const local = from ? from.to.clone().invert().multiply(to) : to;
    return node ? [{ node, local, clip: new Quaternion() }] : [];
  });
  let posed = false;

  return {
    release() {
      // 클립 값이 안 변한 뼈는 믹서가 다시 쓰지 않으므로 직접 되돌려야 자세가 남지 않는다
      if (posed) for (const j of joints) j.node.quaternion.copy(j.clip);
      posed = false;
    },
    apply(k) {
      if (k <= 0) return 0;
      for (const j of joints) {
        j.clip.copy(j.node.quaternion);
        j.node.quaternion.slerp(j.local, k);
      }
      posed = true;
      return DROP * k;
    },
  };
}
