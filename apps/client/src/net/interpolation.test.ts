import { describe, expect, test } from 'vitest';
import {
  createInterpolator,
  createMoveThrottle,
  INTERPOLATION_DELAY_MS,
  lerpAngle,
  MOVE_SEND_INTERVAL_MS,
  type Pose,
} from './interpolation';

const pose = (x: number, z: number, ry = 0): Pose => ({ x, z, ry });

describe('원격 위치 보간', () => {
  test('두 스냅숏 사이를 100ms 늦게 선형 보간한다', () => {
    const it = createInterpolator();
    it.push('a', 1000, pose(0, 0));
    it.push('a', 1066, pose(0.66, 0.33));
    // 렌더 시각 1133 → 1033 시점 = 두 스냅숏의 정확히 중간
    expect(INTERPOLATION_DELAY_MS).toBe(100);
    const p = it.sample('a', 1133);
    expect(p?.x).toBeCloseTo(0.33);
    expect(p?.z).toBeCloseTo(0.165);
  });

  test('지연 시점이 첫 스냅숏보다 이르면 첫 값, 마지막보다 늦으면 마지막 값(외삽하지 않음)', () => {
    const it = createInterpolator();
    it.push('a', 1000, pose(1, 1));
    it.push('a', 1066, pose(2, 1));
    expect(it.sample('a', 1050)).toEqual(pose(1, 1));
    expect(it.sample('a', 5000)).toEqual(pose(2, 1));
  });

  test('스냅숏이 하나뿐이면 그 값, 없는 주민이면 null', () => {
    const it = createInterpolator();
    it.push('a', 1000, pose(3, 4, 1));
    expect(it.sample('a', 1000)).toEqual(pose(3, 4, 1));
    expect(it.sample('b', 1000)).toBe(null);
  });

  test('각도는 최단 경로로 보간한다(+π 근처 → -π 근처는 ±π를 지나간다)', () => {
    const it = createInterpolator();
    it.push('a', 0, pose(0, 0, Math.PI - 0.1));
    it.push('a', 100, pose(0, 0, -Math.PI + 0.1));
    const ry = it.sample('a', 150)?.ry ?? 0;
    // 중간은 0이 아니라 ±π
    expect(Math.abs(Math.cos(ry) + 1)).toBeLessThan(1e-6);
    expect(lerpAngle(0.1, -0.1, 0.5)).toBeCloseTo(0);
    expect(Math.cos(lerpAngle(3, -3, 0.5))).toBeCloseTo(-1);
  });

  test('유한하지 않은 값(NaN·Infinity)은 버리고 마지막 정상 위치를 유지한다', () => {
    const it = createInterpolator();
    it.push('a', 1000, pose(1, 2, 0.5));
    it.push('a', 1066, pose(1, 2, Infinity));
    it.push('a', 1100, pose(Number.NaN, 2, 0));
    it.push('a', 1130, pose(1, -Infinity, 0));
    expect(it.bufferSize('a')).toBe(1);
    expect(it.sample('a', 1300)).toEqual(pose(1, 2, 0.5));
  });

  test('크게 순간이동하면 보간하지 않고 바로 새 위치로 간다', () => {
    const it = createInterpolator();
    it.push('a', 1000, pose(0, 0));
    it.push('a', 1066, pose(30, 0));
    expect(it.sample('a', 1100)).toEqual(pose(30, 0));
  });

  test('한참 멈춰 있다가 움직이면 멈춘 자리에서부터 보간한다(긴 공백을 한 번에 건너뛰지 않음)', () => {
    const it = createInterpolator();
    it.push('a', 0, pose(0, 0));
    it.push('a', 5000, pose(0.3, 0));
    // 5000 직전까지는 제자리
    expect(it.sample('a', 4900 + INTERPOLATION_DELAY_MS - 1)?.x).toBeCloseTo(0);
    expect(it.sample('a', 5000 + INTERPOLATION_DELAY_MS)?.x).toBeCloseTo(0.3);
  });

  test('오래된 스냅숏은 정리한다', () => {
    const it = createInterpolator();
    for (let t = 0; t <= 5000; t += 66) it.push('a', t, pose(t / 1000, 0));
    expect(it.bufferSize('a')).toBeLessThanOrEqual(20);
    it.remove('a');
    expect(it.sample('a', 5000)).toBe(null);
  });

  test('같은 시각이나 과거 시각의 스냅숏은 앞의 것을 덮거나 버린다', () => {
    const it = createInterpolator();
    it.push('a', 1000, pose(0, 0));
    it.push('a', 1000, pose(1, 0));
    it.push('a', 900, pose(9, 0));
    expect(it.bufferSize('a')).toBe(1);
    expect(it.sample('a', 1200)).toEqual(pose(1, 0));
  });
});

describe('이동 송신 조절', () => {
  test('80ms 안의 여러 호출은 한 번만 보낸다', () => {
    const sent: Pose[] = [];
    const throttle = createMoveThrottle((p) => sent.push(p));
    expect(MOVE_SEND_INTERVAL_MS).toBe(80);
    throttle.update(pose(0, 0), 0);
    throttle.update(pose(0.1, 0), 16);
    throttle.update(pose(0.2, 0), 33);
    throttle.update(pose(0.3, 0), 79);
    expect(sent).toEqual([pose(0, 0)]);
    throttle.update(pose(0.4, 0), 80);
    expect(sent).toEqual([pose(0, 0), pose(0.4, 0)]);
  });

  test('값이 같으면 시간이 지나도 보내지 않는다', () => {
    const sent: Pose[] = [];
    const throttle = createMoveThrottle((p) => sent.push(p));
    throttle.update(pose(1, 2, 0.5), 0);
    throttle.update(pose(1, 2, 0.5), 200);
    throttle.update(pose(1.00001, 2, 0.5), 400);
    expect(sent).toHaveLength(1);
  });

  test('멈춘 마지막 위치는 간격이 지난 다음 호출에서 보낸다', () => {
    const sent: Pose[] = [];
    const throttle = createMoveThrottle((p) => sent.push(p));
    throttle.update(pose(0, 0), 0);
    throttle.update(pose(0.2, 0), 40);
    throttle.update(pose(0.2, 0), 90);
    expect(sent.at(-1)).toEqual(pose(0.2, 0));
  });

  test('던지기 직전에는 간격을 기다리지 않고 지금 자리를 보낸다', () => {
    const sent: Pose[] = [];
    const throttle = createMoveThrottle((p) => sent.push(p));
    throttle.update(pose(0, 0), 0);
    throttle.update(pose(0.2, 0), 10, true);
    throttle.update(pose(0.2, 0), 11, true);
    expect(sent).toEqual([pose(0, 0), pose(0.2, 0)]);
  });

  test('서버가 되돌린 위치로 맞추면 그 자리는 다시 보내지 않는다', () => {
    const sent: Pose[] = [];
    const throttle = createMoveThrottle((p) => sent.push(p));
    throttle.update(pose(5, 5), 0);
    throttle.reset(pose(1, 1));
    throttle.update(pose(1, 1), 500);
    expect(sent).toEqual([pose(5, 5)]);
  });
});
