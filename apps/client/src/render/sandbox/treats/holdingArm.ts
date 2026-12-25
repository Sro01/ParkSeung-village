import { Quaternion, Vector3, type Object3D } from 'three';
import { reachArm } from '../avatars';

/** 간식을 든 왼팔의 자세. 쓰다듬기·인사·던지기 동작은 오른팔을 써서 겹치지 않는다 */
export type HoldPose = 'roast' | 'bite' | 'mug' | 'sip';

// 몸통 뼈 기준. 어깨가 넓은 모델도 손이 몸 앞에 오게, x는 가운데에서 잰 거리와 어깨에서 잰 거리의 중간쯤으로 정했다
const HANDS: Readonly<Record<HoldPose, readonly [number, number, number]>> = {
  roast: [0.36, 0.26, 0.36],
  bite: [0.3, 0.4, 0.36],
  mug: [0.25, 0.27, 0.36],
  sip: [0.2, 0.49, 0.29],
};
const ELBOW = new Vector3(0.6, -1, -0.1);
// 아래팔 뼈에서 손바닥까지(m)
const FORE_ARM = 0.22;
const RAISE_MS = 180;
const POSE_TAU_MS = 90;

export interface HoldingArm {
  /** 주민 뷰의 update 뒤에 매 프레임 부른다. null이면 클립의 팔로 돌아가고, 다 돌아가면 false */
  update(pose: HoldPose | null, dtMs: number): boolean;
  /** 손의 월드 위치 */
  hand(out: Vector3): Vector3;
}

export function createHoldingArm(root: Object3D): HoldingArm | null {
  const arm = root.getObjectByName('B_ArmL');
  const fore = root.getObjectByName('B_ForeArmL');
  if (!arm || !fore) return null;
  const solve = (at: readonly [number, number, number]) =>
    reachArm(arm.position, new Vector3(...at), ELBOW, fore.position.y, FORE_ARM);
  const poses = {
    roast: solve(HANDS.roast),
    bite: solve(HANDS.bite),
    mug: solve(HANDS.mug),
    sip: solve(HANDS.sip),
  };
  const joints = [
    { bone: arm, part: 'arm' },
    { bone: fore, part: 'foreArm' },
  ] as const;
  const states = joints.map((joint) => ({
    ...joint,
    clip: new Quaternion(),
    held: new Quaternion(),
    wrote: new Quaternion(),
  }));
  let weight = 0;

  return {
    update(pose, dtMs) {
      const fresh = weight === 0;
      if (fresh && !pose) return false;
      weight = Math.min(1, Math.max(0, weight + ((pose ? 1 : -1) * dtMs) / RAISE_MS));
      for (const s of states) {
        // 믹서는 값이 그대로인 뼈를 다시 쓰지 않는다: 내가 쓴 값이 남아 있으면 클립의 자세는 지난번 그대로다
        if (fresh || !s.bone.quaternion.equals(s.wrote)) s.clip.copy(s.bone.quaternion);
        if (pose) {
          if (fresh) s.held.copy(poses[pose][s.part]);
          else s.held.slerp(poses[pose][s.part], 1 - Math.exp(-dtMs / POSE_TAU_MS));
        }
        s.bone.quaternion.slerpQuaternions(s.clip, s.held, weight);
        if (weight === 0) s.bone.quaternion.copy(s.clip);
        s.wrote.copy(s.bone.quaternion);
      }
      return weight > 0;
    },
    hand(out) {
      fore.updateWorldMatrix(true, false);
      return out.set(0, FORE_ARM, 0).applyMatrix4(fore.matrixWorld);
    },
  };
}
