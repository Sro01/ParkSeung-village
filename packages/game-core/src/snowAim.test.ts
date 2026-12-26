import { expect, test } from 'vitest';
import {
  aimAtPoint,
  aimLook,
  AIM_RANGE_M,
  aimSnowball,
  DRAG_FAR_M,
  DRAG_NEAR_M,
  dragLift,
  FREE_LIFT,
  LOOK_PULL,
  type AimTarget,
} from './snowAim';
import { SNOWBALL_HAND_AHEAD, snowballAt, throwPath, type SnowballPath } from './snow';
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

test('앞쪽 ±50°, 14m 안의 사람만 겨누고, 없으면 앞쪽으로 던진다', () => {
  const free = { target: null, ry: 0.4, lift: FREE_LIFT };
  expect(aimSnowball(me, 0.4, [], open)).toEqual(free);
  expect(aimSnowball(me, 0.4, [at(0, AIM_RANGE_M + 0.1), at(0, -3)], open)).toEqual(free);
  const deg = (a: number) =>
    at(Math.sin((a * Math.PI) / 180) * 5, Math.cos((a * Math.PI) / 180) * 5);
  const inside = deg(49);
  expect(aimSnowball(me, 0, [inside], open).target).toBe(inside);
  expect(aimSnowball(me, 0, [deg(51)], open).target).toBeNull();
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

test('겨누던 사람은 비슷한 사람이 끼어들어도 그대로고, 확실히 나은 사람이 오면 넘어간다', () => {
  const a = at(1, 7);
  const b = at(-0.9, 6.9);
  const pick = (held: AimTarget | null, ...all: AimTarget[]) =>
    aimSnowball(me, 0, all, open, held).target;
  expect(pick(null, a, b)).toBe(b);
  expect(pick(a, a, b)).toBe(a);
  expect(pick(a, a, at(0, 3))).not.toBe(a);
  // 범위 끝을 넘나들어도 깜빡이지 않는다
  const edge = at(0, AIM_RANGE_M + 0.5);
  expect([pick(null, edge), pick(edge, edge)]).toEqual([null, edge]);
});

test('끈 세기만큼 떨어진 땅에 닿는다: 발치부터 최대 거리까지', () => {
  for (const power of [0, 0.1, 0.3, 0.5, 0.8, 1]) {
    const path = throwPath(me, 0, dragLift(power));
    let t = 0;
    while (snowballAt(path, t, { ...me }).y > 0) t += 0.001;
    const want = DRAG_NEAR_M + (DRAG_FAR_M - DRAG_NEAR_M) * power;
    expect(snowballAt(path, t, { ...me }).z).toBeCloseTo(want, 1);
  }
  expect([dragLift(-1), dragLift(9)]).toEqual([dragLift(0), dragLift(1)]);
});

test('본 곳에 떨어지게 올려 던진다: 땅·벽·위아래. 닿지 않으면 가장 멀리', () => {
  for (const [x, y, z] of [
    [0, 0, 4],
    [5, 0, 9],
    [-3, 2.5, 6],
    [2, 0.8, -12],
    [0, 4, 8],
  ] as const) {
    const { ry, lift } = aimAtPoint(me, { x, y, z });
    const path = throwPath(me, ry, lift);
    const sec = (Math.hypot(x, z) - SNOWBALL_HAND_AHEAD) / Math.hypot(path.vx, path.vz);
    const end = snowballAt(path, sec, { ...me });
    expect(Math.hypot(end.x - x, end.y - y, end.z - z)).toBeLessThan(0.01);
  }
  expect(aimAtPoint(me, { x: 0, y: 0, z: 24 })).toEqual({ ry: 0, lift: 1 });
});

test('1인칭 조준 도움: 조준점 가까이의 사람만 끌어당기고, 뛴 높이는 따라가지 않는다', () => {
  const eye = { x: 0, y: 1.55, z: 0 };
  const look = (yaw: number, pitch = 0) => ({
    x: Math.sin(yaw) * Math.cos(pitch),
    y: Math.sin(pitch),
    z: Math.cos(yaw) * Math.cos(pitch),
  });
  for (const d of [1.2, 4, 9, 13]) {
    const target = at(0, d);
    for (const off of [0, LOOK_PULL * 0.7, -LOOK_PULL * 0.7]) {
      const aim = aimLook(me, eye, look(off), [target], open)!;
      expect(aim.target).toBe(target);
      const body = { ...target, r: SNOW_BODY_RADIUS, y0: 0, y1: SNOW_BODY_HEIGHT };
      expect(firstSnowTarget(throwPath(me, aim.ry, aim.lift), 0, 2, [body])).not.toBeNull();
    }
  }
  const far = at(0, 9);
  expect(aimLook(me, eye, look(LOOK_PULL * 1.3), [far], open)).toBeNull();
  // 겨누던 사람은 조금 벗어나도 놓지 않는다
  expect(aimLook(me, eye, look(LOOK_PULL * 1.2), [far], open, far)?.target).toBe(far);
  // 머리 위를 봐도 몸 안쪽을, 벽 너머는 겨누지 않는다
  expect(aimLook(me, eye, look(0, 0.1), [far], open)?.target).toBe(far);
  expect(aimLook(me, eye, look(0), [far], () => false)).toBeNull();
  // 둘 가운데 조준점에 가까운 쪽
  const near = at(1, 9);
  expect(aimLook(me, eye, look(0.09), [far, near], open)?.target).toBe(near);
});
