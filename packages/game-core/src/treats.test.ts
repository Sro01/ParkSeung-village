import { COCOA_SIPS, FIRE_RADIUS, ROAST_GOLDEN, ROAST_MS } from '@psv/shared';
import { describe, expect, it } from 'vitest';
import { afterBite, freshTreat, roastAfter, roastOf, treatInReach, treatNear } from './treats';

describe('마시멜로 굽기', () => {
  it('ROAST_MS 동안 고르게 구워지고 새까매지면 멈춘다', () => {
    expect(roastAfter(freshTreat('marshmallow'), ROAST_MS / 2)).toBeCloseTo(50);
    expect(roastAfter(90, ROAST_MS)).toBe(100);
    expect(roastAfter(30, -500)).toBe(30);
  });

  it('노릇한 구간의 양 끝은 노릇노릇이다', () => {
    const { from, to } = ROAST_GOLDEN;
    expect([from - 1, from, to, to + 1].map(roastOf)).toEqual(['raw', 'golden', 'golden', 'burnt']);
  });
});

it('마시멜로는 한 입에 없어지고 핫초코는 정한 모금만큼 마신다', () => {
  expect(afterBite('marshmallow', 60)).toBeNull();
  let left: number | null = freshTreat('cocoa');
  let sips = 0;
  for (; left !== null; sips++) left = afterBite('cocoa', left);
  expect(sips).toBe(COCOA_SIPS);
});

it('자리에서 닿는 거리와 여유를 본다', () => {
  const spots = { fire: { x: 0, z: 0 }, cocoa: { x: 20, z: 0 } };
  const edge = { x: FIRE_RADIUS + 0.3, z: 0 };
  expect(treatInReach(spots, 'marshmallow', edge)).toBe(false);
  expect(treatInReach(spots, 'marshmallow', edge, 0.5)).toBe(true);
  expect(treatNear(spots, { x: 1, z: 1 })).toBe('marshmallow');
  expect(treatNear(spots, { x: 19, z: 1 })).toBe('cocoa');
  expect(treatNear(spots, { x: 10, z: 0 })).toBeNull();
});
