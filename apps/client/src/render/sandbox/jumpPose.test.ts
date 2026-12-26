import { Group, Object3D, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createJumpPoser } from './jumpPose';

/** 주민 glb와 같은 뼈 자리의 다리 */
function legRig() {
  const rig = new Group();
  const add = (name: string, parent: Object3D, y: number) => {
    const bone = new Object3D();
    bone.name = name;
    bone.position.y = y;
    parent.add(bone);
    return bone;
  };
  const hips = add('B_Hips', rig, 0.78);
  const leg = add('B_LegL', hips, 0);
  leg.quaternion.set(1, 0, 0, 0);
  const shin = add('B_ShinL', leg, 0.36);
  const foot = add('B_FootL', shin, 0.32);
  foot.quaternion.set(0, -Math.SQRT1_2, Math.SQRT1_2, 0);
  const sole = () => {
    rig.updateMatrixWorld(true);
    return {
      at: foot.getWorldPosition(new Vector3()),
      q: foot.getWorldQuaternion(new Quaternion()),
    };
  };
  return { rig, hips, leg, sole };
}

describe('뛰는 자세', () => {
  it('웅크려도 발은 땅에 붙어 있고, 접으면 발이 올라온다', () => {
    const { rig, hips, sole } = legRig();
    const poser = createJumpPoser(rig);
    const stand = sole();
    poser.apply(0, 1);
    const low = sole();
    expect(hips.position.y).toBeLessThan(0.65);
    expect(low.at.distanceTo(stand.at)).toBeLessThan(0.01);
    expect(low.q.angleTo(stand.q)).toBeLessThan(0.01);
    poser.restore();
    poser.apply(1, 0);
    expect(sole().at.y).toBeGreaterThan(stand.at.y + 0.1);
  });

  it('믹서가 다시 쓰지 않는 뼈도 클립의 자세로 돌아온다', () => {
    const { rig, leg, hips } = legRig();
    const poser = createJumpPoser(rig);
    const clip = leg.quaternion.clone();
    for (const [tuck, crouch] of [
      [1, 0],
      [0.4, 0],
      [0, 0.8],
      [0, 0],
    ] as const) {
      poser.restore();
      poser.apply(tuck, crouch);
    }
    expect(leg.quaternion.equals(clip)).toBe(true);
    expect(hips.position.y).toBe(0.78);
  });
});
