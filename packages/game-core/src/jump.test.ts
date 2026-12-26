import { describe, expect, it } from 'vitest';
import {
  createJump,
  JUMP_BUFFER_MS,
  JUMP_HEIGHT,
  JUMP_MS,
  jumpHeight,
  pressJump,
  stepJump,
} from './jump';

describe('점프', () => {
  it('약 1m를 0.6초 안팎으로 뛰고, 오를 때보다 빨리 떨어진다', () => {
    const heights = Array.from({ length: JUMP_MS + 1 }, (_, ms) => jumpHeight(ms));
    const top = heights.indexOf(Math.max(...heights));
    expect(heights[top]).toBe(JUMP_HEIGHT);
    expect(JUMP_HEIGHT).toBeGreaterThanOrEqual(0.9);
    expect(JUMP_HEIGHT).toBeLessThanOrEqual(1.1);
    expect(JUMP_MS).toBeGreaterThanOrEqual(550);
    expect(JUMP_MS).toBeLessThanOrEqual(650);
    expect(JUMP_MS - top).toBeLessThan(top);
    expect([jumpHeight(-50), jumpHeight(0), jumpHeight(JUMP_MS), jumpHeight(9999)]).toEqual([
      0, 0, 0, 0,
    ]);
  });

  it('30·60·120Hz에서 이어 뛴 두 번째 점프까지 같은 때 같은 높이다', () => {
    const at = [100, 300, 500, 700, 900, 1100];
    const runs = [30, 60, 120].map((hz) => {
      const jump = createJump();
      pressJump(jump);
      const seen: number[] = [];
      for (let i = 1; i <= hz * 1.1 + 1e-6; i++) {
        stepJump(jump, 1000 / hz, true);
        const ms = Math.round((i * 1000) / hz);
        if (ms === 500) pressJump(jump);
        if (at.includes(ms)) seen.push(jumpHeight(jump.ms ?? 0));
      }
      return seen;
    });
    expect(runs[0]).toHaveLength(at.length);
    expect(runs[0]?.every((h) => h > 0)).toBe(true);
    for (const run of runs)
      run.forEach((h, i) => expect(h).toBeCloseTo(jumpHeight((at[i] ?? 0) % JUMP_MS), 6));
  });

  it('공중에서 다시 뛰지 않고, 닿기 직전에 누른 것만 닿자마자 이어진다', () => {
    const jump = createJump();
    expect(pressJump(jump)).toBe(true);
    stepJump(jump, JUMP_MS - JUMP_BUFFER_MS - 10, true);
    expect(pressJump(jump)).toBe(false);
    expect(jump.again).toBe(false);
    stepJump(jump, 20, true);
    expect(pressJump(jump)).toBe(false);
    expect(stepJump(jump, JUMP_BUFFER_MS, true)).toBe('again');
    // 한 번 누른 것으로 계속 뛰지는 않는다
    expect(stepJump(jump, JUMP_MS, true)).toBe('landed');
    expect(jump.ms).toBeNull();
    expect(stepJump(jump, 16, true)).toBeNull();
  });

  it('닿을 때 뛸 수 없게 됐으면 눌러 둔 점프를 버린다', () => {
    const jump = createJump();
    pressJump(jump);
    stepJump(jump, JUMP_MS - 50, true);
    pressJump(jump);
    expect(stepJump(jump, 60, false)).toBe('landed');
    expect(jump).toEqual(createJump());
  });
});
