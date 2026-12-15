import { describe, expect, test } from 'vitest';
import { VILLAGE_REVEAL_PLAYS } from '@psv/shared';
import { recordPlay } from './village';
import type { VillageProgress } from './village';

const playN = (n: number, start: VillageProgress = { plays: 0, revealedAt: null }) => {
  let v = start;
  const results = [];
  for (let i = 1; i <= n; i++) {
    const r = recordPlay(v, i * 1000);
    results.push(r);
    v = r.next;
  }
  return results;
};

describe('recordPlay', () => {
  test('1~10판은 장식 인덱스 0~9', () => {
    const results = playN(VILLAGE_REVEAL_PLAYS);
    expect(results.map((r) => r.decorationIndex)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(results.map((r) => r.next.plays)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  test('10판째에 반전, 11판째엔 반전 없음', () => {
    const results = playN(12);
    expect(results.filter((r) => r.revealedNow)).toHaveLength(1);
    const tenth = results[9]!;
    expect(tenth.revealedNow).toBe(true);
    expect(tenth.next).toEqual({ plays: 10, revealedAt: 10_000 });
    for (const r of results.slice(0, 9)) expect(r.next.revealedAt).toBe(null);
    for (const r of results.slice(10)) {
      expect(r.revealedNow).toBe(false);
      expect(r.decorationIndex).toBe(null);
      expect(r.next.revealedAt).toBe(10_000);
    }
    expect(results[11]!.next.plays).toBe(12);
  });

  test('이미 반전된 마을은 다시 반전하지 않음', () => {
    const r = recordPlay({ plays: 9, revealedAt: 5 }, 99);
    expect(r.revealedNow).toBe(false);
    expect(r.decorationIndex).toBe(9);
    expect(r.next).toEqual({ plays: 10, revealedAt: 5 });
  });

  test('입력을 바꾸지 않음', () => {
    const v = Object.freeze({ plays: 9, revealedAt: null });
    const r = recordPlay(v, 1);
    expect(v).toEqual({ plays: 9, revealedAt: null });
    expect(r.next).not.toBe(v);
  });
});
