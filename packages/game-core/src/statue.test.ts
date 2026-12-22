import { createProgress } from '@psv/shared';
import { describe, expect, test } from 'vitest';
import { canClaimStatue, claimStatue } from './statue';

// 서울 2026-12-23 23:59 / 2026-12-24 00:01
const BEFORE = Date.parse('2026-12-23T14:59:00Z');
const AFTER = Date.parse('2026-12-23T15:01:00Z');

describe('claimStatue', () => {
  const fresh = createProgress('p', '주민', 'male', 0);

  test('처음이면 +5, 받은 날을 남긴다', () => {
    const r = claimStatue(fresh, BEFORE);
    expect(r.gained).toBe(5);
    expect(r.progress).toMatchObject({ bugeo: fresh.bugeo + 5, statueDay: '2026-12-23' });
  });

  test('같은 날 두 번째는 0이고 같은 객체', () => {
    const once = claimStatue(fresh, BEFORE).progress;
    const twice = claimStatue(once, BEFORE);
    expect(twice.gained).toBe(0);
    expect(twice.progress).toBe(once);
  });

  test('서울 자정이 지나면 다시 +5', () => {
    const once = claimStatue(fresh, BEFORE).progress;
    const next = claimStatue(once, AFTER);
    expect(next.gained).toBe(5);
    expect(next.progress.statueDay).toBe('2026-12-24');
  });

  test('시계를 되돌려도 받지 못한다', () => {
    const tomorrow = claimStatue(fresh, AFTER).progress;
    expect(canClaimStatue(tomorrow, BEFORE)).toBe(false);
    expect(claimStatue(tomorrow, BEFORE).progress).toBe(tomorrow);
  });
});
