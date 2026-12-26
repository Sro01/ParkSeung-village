import { Quaternion, Vector3, type Object3D } from 'three';

const X = new Vector3(1, 0, 0);
const UP = new Vector3(0, 1, 0);
const bend = (rad: number) => new Quaternion().setFromAxisAngle(X, rad);
// 다리 뼈는 아래를 보는 것이 π, 앞으로 들수록 준다. 정강이는 늘수록 뒤로 접힌다
const leg = (lift: number) => bend(Math.PI - lift);
const armTo = (side: number) =>
  new Quaternion().setFromUnitVectors(UP, new Vector3(side * 0.7, -0.7, 0.35).normalize());

/** 공중: 두 다리를 조금 다르게 접고 팔을 옆으로 든다 */
const TUCK: Readonly<Record<string, Quaternion>> = {
  B_Spine: bend(0.12),
  B_LegL: leg(1.15),
  B_ShinL: bend(1.6),
  B_LegR: leg(0.75),
  B_ShinR: bend(1.5),
  B_ArmL: armTo(1),
  B_ForeArmL: bend(-0.25),
  B_ArmR: armTo(-1),
  B_ForeArmR: bend(-0.25),
};
// 웅크릴 때 허벅지·정강이가 기운 각도. 발이 제자리에 남게 엉덩이를 그만큼 내린다(뼈 길이 0.36·0.32m)
const THIGH = 0.65;
const SHIN = 0.75;
const HIPS_DROP = 0.36 * (1 - Math.cos(THIGH)) + 0.32 * (1 - Math.cos(SHIN));

/** 뛰는 자세를 클립 위에 덮는다. 주민 glb에 점프 클립이 없다 */
export interface JumpPoser {
  /** 믹서보다 먼저: 덮었던 뼈를 클립의 자세로 돌려놓는다(믹서는 값이 그대로인 뼈를 다시 쓰지 않는다) */
  restore(): void;
  /** 믹서 뒤에 */
  apply(tuck: number, crouch: number): void;
}

export function createJumpPoser(rig: Object3D): JumpPoser {
  const joint = (name: string, crouched?: Quaternion) => {
    const bone = rig.getObjectByName(name);
    return bone && { bone, clip: new Quaternion(), tuck: TUCK[name], crouched };
  };
  const foot = (name: string) => {
    const rest = rig.getObjectByName(name)?.quaternion;
    return joint(name, rest && bend(-SHIN).multiply(rest));
  };
  const joints = [
    joint('B_Spine', bend(0.25)),
    ...['L', 'R'].flatMap((side) => [
      joint(`B_Leg${side}`, leg(THIGH)),
      joint(`B_Shin${side}`, bend(THIGH + SHIN)),
      foot(`B_Foot${side}`),
      joint(`B_Arm${side}`),
      joint(`B_ForeArm${side}`),
    ]),
  ].filter((j) => j !== undefined);
  const hips = rig.getObjectByName('B_Hips');
  let hipsY = 0;
  let posed = false;
  return {
    restore() {
      if (!posed) return;
      posed = false;
      for (const j of joints) j.bone.quaternion.copy(j.clip);
      if (hips) hips.position.y = hipsY;
    },
    apply(tuck, crouch) {
      if (tuck === 0 && crouch === 0) return;
      posed = true;
      for (const j of joints) {
        const q = j.bone.quaternion;
        j.clip.copy(q);
        if (j.tuck && tuck > 0) q.slerp(j.tuck, tuck);
        if (j.crouched && crouch > 0) q.slerp(j.crouched, crouch);
      }
      if (!hips) return;
      hipsY = hips.position.y;
      hips.position.y -= HIPS_DROP * crouch;
    },
  };
}
