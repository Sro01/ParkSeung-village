import { expect, test } from 'vitest';
import { AIM_RANGE_M, aimSnowball, FREE_LIFT, type AimTarget } from './snowAim';
import { snowballAt, throwPath, type SnowballPath } from './snow';
import { firstSnowTarget, SNOW_BODY_HEIGHT, SNOW_BODY_RADIUS } from './snowFight';

const me = { x: 0, y: 0, z: 0 };
const open = () => true;
const at = (x: number, z: number, rest: Partial<AimTarget> = {}): AimTarget => ({
  x,
  z,
  y: 0,
  vx: 0,
  vz: 0,
  ...rest,
});

/** 겨눈 대로 던지면 그 사람(움직이면 그때 있을 자리)이 맞는지 */
function hits(target: AimTarget, ry = 0): boolean {
  const aim = aimSnowball(me, ry, [target], open);
  if (aim.target !== target) return false;
  const path = throwPath(me, aim.ry, aim.lift);
  for (let t = 0; t < 2; t += 0.02) {
    const lag = t + 0.12;
    const body = {
      x: target.x + target.vx * lag,
      z: target.z + target.vz * lag,
      r: SNOW_BODY_RADIUS,
      y0: target.y,
      y1: target.y + SNOW_BODY_HEIGHT,
    };
    if (snowballAt(path, t, { ...me }).y < 0) return false;
    if (firstSnowTarget(path, t, t + 0.02, [body])) return true;
  }
  return false;
}

test('가까이·멀리·높은 곳에 선 사람을 맞힌다', () => {
  for (const d of [1, 3, 7, 10, 13.5]) expect(hits(at(0, d)), `${d}m`).toBe(true);
  expect(hits(at(2, 8))).toBe(true);
  expect(hits(at(0, 6, { y: 1.5 }))).toBe(true);
});

test('옆으로 걷는 사람은 앞질러 맞힌다', () => {
  expect(hits(at(0, 6, { vx: 2 }))).toBe(true);
  expect(hits(at(0, 9, { vx: -2 }))).toBe(true);
});

test('바라보는 쪽 ±35°, 14m 안의 사람만 겨누고, 없으면 바라보는 쪽으로 던진다', () => {
  const free = { target: null, ry: 0.4, lift: FREE_LIFT };
  expect(aimSnowball(me, 0.4, [], open)).toEqual(free);
  expect(aimSnowball(me, 0.4, [at(0, AIM_RANGE_M + 0.1), at(0, -3)], open)).toEqual(free);
  const deg = (a: number) =>
    at(Math.sin((a * Math.PI) / 180) * 5, Math.cos((a * Math.PI) / 180) * 5);
  const inside = deg(34);
  expect(aimSnowball(me, 0, [inside], open).target).toBe(inside);
  expect(aimSnowball(me, 0, [deg(36)], open).target).toBeNull();
  // 등 뒤(±π)를 넘어가도 각도를 바르게 잰다
  const behind = at(-0.3, -5);
  expect(aimSnowball(me, Math.PI - 0.05, [behind], open).target).toBe(behind);
});

test('정면에 가깝고 가까운 사람을 고르고, 벽 뒤 사람은 건너뛴다', () => {
  const front = at(0, 6);
  const side = at(3, 6);
  const far = at(0, 12);
  expect(aimSnowball(me, 0, [side, far, front], open).target).toBe(front);
  const wallAtFive = (_: SnowballPath, t: number) => t * 15 < 5;
  const near = at(1.5, 4);
  expect(aimSnowball(me, 0, [front, near], wallAtFive).target).toBe(near);
  expect(aimSnowball(me, 0, [front], wallAtFive).target).toBeNull();
});
