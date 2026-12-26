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

  test('보내는 간격(83ms)과 패치 간격(66ms)이 어긋나도 같은 빠르기로 달린다', () => {
    const it = createInterpolator();
    const SPEED = 8.7;
    const patches: { at: number; x: number }[] = [];
    let seen = -1;
    for (let at = 0; at < 6000; at += 66.7) {
      const sent = Math.floor(at / 83.3);
      if (sent !== seen) patches.push({ at, x: (sent * 83.3 * SPEED) / 1000 });
      seen = sent;
    }
    const xs: number[] = [];
    for (let now = 0; now < 6000; now += 16.7) {
      while (patches[0] && patches[0].at <= now) {
        const p = patches.shift();
        if (p) it.push('a', p.at, pose(p.x, 0));
      }
      xs.push(it.sample('a', now)?.x ?? 0);
    }
    // 첫 0.6초(박자를 익히는 동안)를 빼고 100ms 구간마다 잰다
    const speeds = xs.slice(42).map((x, i) => ((x - (xs[i + 36] ?? 0)) / 100.2) * 1000);
    expect(Math.min(...speeds)).toBeGreaterThan(SPEED * 0.85);
    expect(Math.max(...speeds)).toBeLessThan(SPEED * 1.15);
  });

  test('다른 주민 때문에 같은 자리가 또 와도 달리기가 끊기지 않고, 섰다 다시 달려도 튀지 않는다', () => {
    const it = createInterpolator();
    const SPEED = 8.7;
    const RUN = 1500;
    const CYCLE = 1700;
    const walked = (t: number) =>
      ((Math.floor(t / CYCLE) * RUN + Math.min(t % CYCLE, RUN)) * SPEED) / 1000;
    let patch = 0;
    let running = 0;
    let stalled = 0;
    let prev = 0;
    for (let now = 0; now < 20_000; now += 1000 / 60) {
      for (; patch * 66.7 <= now; patch++) {
        const sentAt = Math.floor((patch * 66.7) / 83.3) * 83.3;
        it.push('a', patch * 66.7, pose(walked(sentAt), 0));
      }
      const x = it.sample('a', now)?.x ?? 0;
      const speed = (x - prev) * 60;
      prev = x;
      if (now < 1000) continue;
      expect(speed).toBeGreaterThanOrEqual(0);
      expect(speed).toBeLessThan(SPEED * 1.25);
      expect(x).toBeLessThanOrEqual(walked(now));
      // 달리는 한가운데(늦게 보이는 만큼 뺀 구간)
      const t = now % CYCLE;
      if (t < 300 || t >= RUN) continue;
      running++;
      if (speed < SPEED * 0.5) stalled++;
    }
    expect(stalled / running).toBeLessThan(0.04);
    // 다 멈추면 마지막 자리에 그대로 선다
    const end = it.sample('a', 21_000);
    it.push('a', 21_000, pose(end?.x ?? 0, 0));
    expect(it.sample('a', 21_050)).toEqual(end);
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
