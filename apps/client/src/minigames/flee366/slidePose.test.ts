import { Bone, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createSlidePose } from './slidePose';

/** resident-male.glb의 뼈 자리(부모 기준). 팔다리 뼈는 아래(-y)를 향해 x축으로 반 바퀴 돌아 있다 */
const BONES: readonly [string, string | null, number, number, boolean?][] = [
  ['B_Hips', null, 0, 0.78],
  ['B_Spine', 'B_Hips', 0, 0.1],
  ['B_Head', 'B_Spine', 0, 0.48],
  ['B_LegL', 'B_Hips', 0.135, 0, true],
  ['B_ShinL', 'B_LegL', 0, 0.36],
  ['B_LegR', 'B_Hips', -0.135, 0, true],
  ['B_ShinR', 'B_LegR', 0, 0.36],
  ['B_ArmL', 'B_Spine', 0.415, 0.39, true],
  ['B_ForeArmL', 'B_ArmL', 0, 0.24],
  ['B_ArmR', 'B_Spine', -0.415, 0.39, true],
  ['B_ForeArmR', 'B_ArmR', 0, 0.24],
];
/** 머리 뼈 기준으로 가장 멀리 나온 모서리(위, 앞): 캡모자 챙·비니·밀짚모자 */
const HAT_CORNERS = [
  [0.58, 0.44],
  [0.65, 0.27],
  [0.57, 0.405],
] as const;
const BANNER_BOTTOM = 1.15;

function rig() {
  const root = new Bone();
  const bones = new Map<string, Bone>();
  for (const [name, parent, x, y, down] of BONES) {
    const b = new Bone();
    b.name = name;
    b.position.set(x, y, 0);
    if (down) b.quaternion.set(1, 0, 0, 0);
    (parent ? bones.get(parent) : root)?.add(b);
    bones.set(name, b);
  }
  return { root, bones };
}
const at = (b: Bone | undefined, y: number, z: number) =>
  b?.localToWorld(new Vector3(0, y, z)) ?? new Vector3(0, NaN, 0);

describe('슬라이드 자세', () => {
  it('다 누우면 모자를 써도 현수막 밑이고, 손발은 땅에 파묻히지 않는다', () => {
    const { root, bones } = rig();
    root.position.y = -createSlidePose(root).apply(1);
    root.updateMatrixWorld(true);
    for (const [y, z] of HAT_CORNERS)
      expect(at(bones.get('B_Head'), y, z).y).toBeLessThan(BANNER_BOTTOM);
    const ends = [
      at(bones.get('B_ShinL'), 0.32, 0),
      at(bones.get('B_ShinR'), 0.32, 0),
      at(bones.get('B_ForeArmR'), 0.26, 0),
    ];
    for (const p of ends) expect(p.y).toBeGreaterThan(-0.05);
    // 발이 앞, 머리가 뒤
    expect(ends[0]?.z).toBeGreaterThan(0.5);
    expect(at(bones.get('B_Head'), 0.2, 0).z).toBeLessThan(-0.5);
  });

  it('다음 프레임에 되돌리면 클립이 준 자세가 그대로 남는다', () => {
    const { root, bones } = rig();
    const before = new Map([...bones].map(([n, b]) => [n, b.quaternion.clone()]));
    const pose = createSlidePose(root);
    pose.apply(1);
    expect(bones.get('B_Spine')?.quaternion.angleTo(new Quaternion())).toBeLessThan(1e-6);
    expect(bones.get('B_Hips')?.quaternion.angleTo(new Quaternion())).toBeGreaterThan(1);
    pose.release();
    for (const [n, b] of bones) expect(b.quaternion.equals(before.get(n)!), n).toBe(true);
    // 눕지 않을 때는 뼈를 건드리지 않는다
    expect(pose.apply(0)).toBe(0);
    for (const [n, b] of bones) expect(b.quaternion.equals(before.get(n)!), n).toBe(true);
  });
});
