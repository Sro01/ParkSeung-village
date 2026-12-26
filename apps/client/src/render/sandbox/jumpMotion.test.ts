import { JUMP_MS } from '@psv/game-core';
import { describe, expect, it } from 'vitest';
import { createJumpMotion } from './jumpMotion';

const FRAME = 1000 / 60;

describe('뛰는 몸', () => {
  it('뜨는 동안 다리를 접었다 닿기 전에 펴고, 닿으면 잠깐 웅크렸다 일어선다', () => {
    const m = createJumpMotion();
    expect(m.press()).toBe(true);
    m.update(300, true);
    expect([m.airborne, m.tuck, m.crouch]).toEqual([true, 1, 0]);
    m.update(290, true);
    expect(m.tuck).toBeLessThan(0.1);
    expect(m.update(20, true)).toBe('landed');
    expect([m.airborne, m.height, m.tuck]).toEqual([false, 0, 0]);
    m.update(100, true);
    expect(m.crouch).toBeCloseTo(1);
    m.update(100, true);
    expect(m.crouch).toBe(0);
  });

  it('남의 점프는 늦춰 시작하고, 앞 점프 중에 온 다음 점프는 닿은 뒤 잇는다', () => {
    const m = createJumpMotion();
    m.launchIn(100);
    m.update(90, false);
    expect(m.airborne).toBe(false);
    m.update(FRAME, false);
    expect(m.airborne).toBe(true);
    m.update(JUMP_MS - 200, false);
    m.launchIn(100);
    m.update(150, false);
    expect(m.airborne).toBe(true);
    expect(m.update(60, false)).toBe('landed');
    expect(m.airborne).toBe(true);
    m.update(300, false);
    expect(m.height).toBeGreaterThan(0.9);
  });
});
