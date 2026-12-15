import { describe, expect, test } from 'vitest';
import { BODY_PARTS, CAT_MOODS } from '@psv/shared';
import type { BodyPart } from '@psv/shared';
import { biteChance, pickBitePart } from './biting';

describe('biteChance', () => {
  test('긴팔이면 물리지 않음', () => {
    for (const mood of CAT_MOODS) expect(biteChance(mood, [])).toBe(0);
  });

  test('기분 나쁠수록 물기 확률 증가', () => {
    expect(biteChance('grumpy', ['leftArm'])).toBeGreaterThan(biteChance('normal', ['leftArm']));
    expect(biteChance('normal', ['leftArm'])).toBeGreaterThan(biteChance('good', ['leftArm']));
    expect(biteChance('good', ['leftArm'])).toBeGreaterThan(0);
  });

  test('노출이 많을수록 조금 더 높고 1을 넘지 않음', () => {
    for (const mood of CAT_MOODS) {
      expect(biteChance(mood, [...BODY_PARTS])).toBeGreaterThan(biteChance(mood, ['neck']));
      expect(biteChance(mood, [...BODY_PARTS])).toBeLessThanOrEqual(1);
    }
  });

  test('같은 부위가 중복돼도 한 번으로 침', () => {
    expect(biteChance('grumpy', ['leftArm', 'leftArm'])).toBe(biteChance('grumpy', ['leftArm']));
  });
});

describe('pickBitePart', () => {
  test('노출 없으면 null', () => {
    expect(pickBitePart([], () => 0.5)).toBeNull();
  });

  test('노출 부위 중 균등 추첨', () => {
    const exposed: BodyPart[] = ['leftArm', 'rightArm', 'neck'];
    expect(pickBitePart(exposed, () => 0)).toBe('leftArm');
    expect(pickBitePart(exposed, () => 0.34)).toBe('rightArm');
    expect(pickBitePart(exposed, () => 0.999_999)).toBe('neck');
  });
});
