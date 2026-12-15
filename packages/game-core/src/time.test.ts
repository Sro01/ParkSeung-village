import { describe, expect, test } from 'vitest';
import { dayKey } from './time';

describe('dayKey', () => {
  test('dayKey는 KST 기준', () => {
    expect(dayKey(Date.UTC(2026, 11, 15, 14, 59))).toBe('2026-12-15'); // KST 23:59
    expect(dayKey(Date.UTC(2026, 11, 15, 15, 0))).toBe('2026-12-16'); // KST 00:00
  });

  test('해·달이 바뀌는 경계와 한 자리 월·일도 YYYY-MM-DD', () => {
    expect(dayKey(Date.UTC(2026, 11, 31, 15, 0))).toBe('2027-01-01');
    expect(dayKey(Date.UTC(2027, 2, 4, 0, 0))).toBe('2027-03-04');
  });
});
