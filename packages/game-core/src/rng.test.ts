import { describe, expect, test } from 'vitest';
import { createRng } from './rng';

const take = (rand: () => number, n: number): number[] => Array.from({ length: n }, () => rand());

describe('createRng', () => {
  test('같은 시드 같은 수열', () => {
    const a = createRng('x');
    const b = createRng('x');
    expect([a(), a()]).toEqual([b(), b()]);
  });

  test('숫자 시드도 결정적', () => {
    expect(take(createRng(42), 5)).toEqual(take(createRng(42), 5));
  });

  test('다른 시드는 다른 수열', () => {
    expect(take(createRng('2026-12-15'), 5)).not.toEqual(take(createRng('2026-12-16'), 5));
    expect(take(createRng(1), 5)).not.toEqual(take(createRng(2), 5));
  });

  test('값은 [0,1) 안에 있고 고르게 퍼짐', () => {
    const values = take(createRng('range'), 10_000);
    for (const v of values) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
    const mean = values.reduce((s, v) => s + v, 0) / values.length;
    expect(mean).toBeGreaterThan(0.45);
    expect(mean).toBeLessThan(0.55);
  });
});
