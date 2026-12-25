import { Color, Object3D, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createHoldingArm } from './holdingArm';
import { roastColor, roastFlame, roastPuff } from './roastLook';

/** 몸통 뼈 하나에 팔만 달린 리그(실제 주민과 같은 길이) */
function rig() {
  const root = new Object3D();
  const arm = new Object3D();
  const fore = new Object3D();
  arm.name = 'B_ArmL';
  fore.name = 'B_ForeArmL';
  arm.position.set(0.32, 0.39, 0);
  fore.position.set(0, 0.24, 0);
  arm.quaternion.set(1, 0, 0, 0);
  root.add(arm);
  arm.add(fore);
  return { root, arm };
}

describe('간식을 든 팔', () => {
  it('들면 손이 몸 앞 정한 자리로 온다', () => {
    const { root } = rig();
    const hold = createHoldingArm(root)!;
    for (let i = 0; i < 60; i++) hold.update('roast', 16);
    expect(hold.hand(new Vector3()).distanceTo(new Vector3(0.36, 0.26, 0.36))).toBeLessThan(0.01);
  });

  it('클립이 멈춰 있든 움직이든 내려놓으면 클립의 팔로 돌아온다', () => {
    const { root, arm } = rig();
    const hold = createHoldingArm(root)!;
    const still = arm.quaternion.clone();
    // 멈춘 클립: 믹서가 뼈를 다시 쓰지 않는다
    for (let i = 0; i < 30; i++) hold.update('mug', 16);
    expect(arm.quaternion.angleTo(still)).toBeGreaterThan(0.5);
    for (let i = 0; i < 30; i++) hold.update(null, 16);
    expect(arm.quaternion.equals(still)).toBe(true);
    // 움직이는 클립: 매 프레임 새 값을 쓴다
    const swing = new Quaternion();
    for (let i = 0; i < 60; i++) {
      swing.setFromAxisAngle(new Vector3(1, 0, 0), 2.6 + i * 0.01);
      arm.quaternion.copy(swing);
      hold.update(i < 30 ? 'mug' : null, 16);
    }
    expect(arm.quaternion.equals(swing)).toBe(true);
    expect(hold.update(null, 16)).toBe(false);
  });
});

it('구울수록 어두워지고, 부풀었다가 타면 쪼그라들며 불이 붙는다', () => {
  const light = [0, 25, 50, 75, 100].map((level) => {
    const { r, g, b } = roastColor(level, new Color());
    return r + g + b;
  });
  expect(light).toEqual([...light].sort((a, b) => b - a));
  expect(roastPuff(70)).toBeGreaterThan(roastPuff(0));
  expect(roastPuff(100)).toBeLessThan(roastPuff(70));
  expect([roastFlame(75), roastFlame(100)]).toEqual([0, 1]);
});
