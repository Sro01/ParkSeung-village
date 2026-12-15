import { describe, expect, it } from 'vitest';
import { createFpsGovernor, lowerTier, pixelRatioFor } from './quality';

function feed(gov: ReturnType<typeof createFpsGovernor>, dtMs: number, totalMs: number) {
  let changed = null;
  for (let t = 0; t < totalMs - 1e-6; t += dtMs) changed = gov.sample(dtMs) ?? changed;
  return changed;
}

describe('createFpsGovernor', () => {
  it('평균 28fps 미만이 5초 이어지면 한 단계 내린다', () => {
    const gov = createFpsGovernor('high');
    expect(feed(gov, 50, 5000)).toBe('mid');
    expect(gov.tier).toBe('mid');
  });

  it('4.9초면 유지한다', () => {
    const gov = createFpsGovernor('high');
    expect(feed(gov, 50, 4900)).toBeNull();
    expect(gov.tier).toBe('high');
  });

  it('평균이 28 이상이면 유지한다', () => {
    const gov = createFpsGovernor('high');
    expect(feed(gov, 1000 / 30, 20000)).toBeNull();
  });

  it('잠깐 느려진 구간이 있어도 최근 5초 평균이 28 이상이면 유지한다', () => {
    const gov = createFpsGovernor('high');
    feed(gov, 50, 2000);
    expect(feed(gov, 1000 / 60, 3000)).toBeNull();
    expect(gov.tier).toBe('high');
  });

  it('내린 뒤에는 새 단계에서 다시 5초를 본다', () => {
    const gov = createFpsGovernor('high');
    feed(gov, 50, 5000);
    expect(feed(gov, 50, 4900)).toBeNull();
    expect(feed(gov, 50, 100)).toBe('low');
  });

  it('low에서는 더 내려가지 않는다', () => {
    const gov = createFpsGovernor('low');
    expect(feed(gov, 100, 30000)).toBeNull();
    expect(gov.tier).toBe('low');
  });

  it('reset은 쌓인 기록을 비운다', () => {
    const gov = createFpsGovernor('mid');
    feed(gov, 50, 4900);
    gov.reset();
    expect(feed(gov, 50, 4900)).toBeNull();
  });
});

describe('품질 단계 값', () => {
  it('lowerTier', () => {
    expect(lowerTier('high')).toBe('mid');
    expect(lowerTier('mid')).toBe('low');
    expect(lowerTier('low')).toBeNull();
  });

  it('픽셀 비율 상한은 2, low는 1', () => {
    expect(pixelRatioFor('high', 3)).toBe(2);
    expect(pixelRatioFor('high', 1.5)).toBe(1.5);
    expect(pixelRatioFor('mid', 3)).toBeLessThanOrEqual(2);
    expect(pixelRatioFor('low', 3)).toBe(1);
    expect(pixelRatioFor('low', 0.8)).toBe(0.8);
  });
});
