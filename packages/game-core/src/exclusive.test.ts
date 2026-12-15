import { describe, expect, test } from 'vitest';
import { createRng } from './rng';
import { pickExclusiveWinner } from './exclusive';

describe('pickExclusiveWinner', () => {
  test('요청 0개면 null', () => {
    expect(pickExclusiveWinner([], () => 0)).toBeNull();
  });

  test('rand=0이면 첫 요청, rand가 1에 가까우면 마지막 요청', () => {
    const reqs = [
      { playerId: 'a', level: 0 },
      { playerId: 'b', level: 3 },
    ];
    expect(pickExclusiveWinner(reqs, () => 0)).toBe('a');
    expect(pickExclusiveWinner(reqs, () => 0.999_999)).toBe('b');
  });

  test('가중치 1+level: 경계값', () => {
    // a 가중치 1, b 가중치 3 → 전체 4. [0, 0.25) a, [0.25, 1) b
    const reqs = [
      { playerId: 'a', level: 0 },
      { playerId: 'b', level: 2 },
    ];
    expect(pickExclusiveWinner(reqs, () => 0.249)).toBe('a');
    expect(pickExclusiveWinner(reqs, () => 0.25)).toBe('b');
  });

  test('분포: level 6 대 level 0은 대략 7:1', () => {
    const rand = createRng('exclusive-dist');
    const reqs = [
      { playerId: 'low', level: 0 },
      { playerId: 'high', level: 6 },
    ];
    let high = 0;
    const n = 8000;
    for (let i = 0; i < n; i++) if (pickExclusiveWinner(reqs, rand) === 'high') high++;
    expect(high / n).toBeGreaterThan(0.85);
    expect(high / n).toBeLessThan(0.9);
  });

  test('같은 playerId가 두 번 들어와도 한 번으로 침', () => {
    const rand = createRng('exclusive-dup');
    const reqs = [
      { playerId: 'a', level: 0 },
      { playerId: 'a', level: 0 },
      { playerId: 'a', level: 0 },
      { playerId: 'b', level: 0 },
    ];
    let a = 0;
    const n = 4000;
    for (let i = 0; i < n; i++) if (pickExclusiveWinner(reqs, rand) === 'a') a++;
    expect(a / n).toBeGreaterThan(0.45);
    expect(a / n).toBeLessThan(0.55);
  });

  test('한 명이면 항상 그 사람', () => {
    expect(pickExclusiveWinner([{ playerId: 'solo', level: 4 }], () => 0.7)).toBe('solo');
  });
});
