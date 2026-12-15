import { describe, expect, test } from 'vitest';
import { createProgress, playerProgressSchema } from './progress';

describe('playerProgressSchema', () => {
  test('새 진행은 그대로 통과한다', () => {
    const p = createProgress('id-1', '고양이집사', 'female', 1000);
    expect(playerProgressSchema.parse(p)).toEqual(p);
  });

  test('모양이 틀린 값은 거부한다', () => {
    const p = createProgress('id-1', '고양이집사', 'female', 1000);
    expect(playerProgressSchema.safeParse({ ...p, bugeo: -1 }).success).toBe(false);
    expect(playerProgressSchema.safeParse({ ...p, gender: 'cat' }).success).toBe(false);
    expect(playerProgressSchema.safeParse({ ...p, playerId: '' }).success).toBe(false);
    expect(playerProgressSchema.safeParse({ ...p, biteMarks: ['tail'] }).success).toBe(false);
    expect(playerProgressSchema.safeParse({ ...p, bestScores: { golf: 1 } }).success).toBe(false);
  });

  test('모르는 필드는 버린다', () => {
    const p = createProgress('id-1', '고양이집사', 'male', 1000);
    expect(playerProgressSchema.parse({ ...p, extra: 1 })).toEqual(p);
  });
});
