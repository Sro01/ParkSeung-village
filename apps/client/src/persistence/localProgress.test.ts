import { createProgress } from '@psv/shared';
import { beforeEach, describe, expect, test } from 'vitest';
import { PROGRESS_KEY, loadProgress, saveProgress } from './localProgress';

describe('기기 진행 저장', () => {
  beforeEach(() => localStorage.clear());

  test('저장한 적이 없으면 null', () => {
    expect(loadProgress()).toBe(null);
  });

  test('손상된 JSON은 null', () => {
    localStorage.setItem(PROGRESS_KEY, '{"version":1,"playerId":');
    expect(loadProgress()).toBe(null);
  });

  test('모양이 다른 값은 null', () => {
    const p = createProgress('id-1', '고양이집사', 'female', 1000);
    localStorage.setItem(PROGRESS_KEY, JSON.stringify({ ...p, bugeo: '많이' }));
    expect(loadProgress()).toBe(null);
    localStorage.setItem(PROGRESS_KEY, JSON.stringify({ ...p, gender: 'cat' }));
    expect(loadProgress()).toBe(null);
    localStorage.setItem(PROGRESS_KEY, JSON.stringify([1, 2, 3]));
    expect(loadProgress()).toBe(null);
    localStorage.setItem(PROGRESS_KEY, 'null');
    expect(loadProgress()).toBe(null);
  });

  test('저장 후 불러오기 왕복', () => {
    const p = {
      ...createProgress('id-1', '고양이집사', 'male', 1000),
      biteMarks: ['neck' as const],
      bestScores: { flee366: 120 },
      affinityDay: {
        dayKey: '2026-12-16',
        gained: 9,
        perInteraction: { pat: 2, dailyGreeting: 1 },
      },
    };
    saveProgress(p);
    expect(localStorage.getItem(PROGRESS_KEY)).not.toBe(null);
    expect(loadProgress()).toEqual(p);
  });
});
