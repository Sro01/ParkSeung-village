import { createProgress } from '@psv/shared';
import { beforeEach, describe, expect, test } from 'vitest';
import { getDb, type Db } from './database';
import {
  backupPlayerProgress,
  deletePlayer,
  getPlayerProgress,
  issueTransferCode,
  playerIdForTransferCode,
  putPlayerProgress,
} from './players';

let db: Db;
beforeEach(() => {
  db = getDb(':memory:');
});

const seq = (...values: number[]) => {
  let i = 0;
  return () => values[i++ % values.length] ?? 0;
};

describe('진행 백업', () => {
  test('없으면 null, 저장하면 그대로 돌려준다', () => {
    expect(getPlayerProgress(db, 'p1')).toBe(null);
    const p = createProgress('p1', '고양이집사', 'male', 1000);
    expect(backupPlayerProgress(db, p)).toBe(true);
    expect(getPlayerProgress(db, 'p1')).toEqual(p);
  });

  test('updatedAt이 저장된 것보다 최신일 때만 바꾼다', () => {
    const p = createProgress('p1', '고양이집사', 'male', 1000);
    backupPlayerProgress(db, { ...p, bugeo: 10, updatedAt: 2000 });
    expect(backupPlayerProgress(db, { ...p, bugeo: 1, updatedAt: 1500 })).toBe(false);
    expect(backupPlayerProgress(db, { ...p, bugeo: 1, updatedAt: 2000 })).toBe(false);
    expect(getPlayerProgress(db, 'p1')?.bugeo).toBe(10);
    expect(backupPlayerProgress(db, { ...p, bugeo: 2, updatedAt: 2001 })).toBe(true);
    expect(getPlayerProgress(db, 'p1')?.bugeo).toBe(2);
  });

  test('putPlayerProgress는 시각과 상관없이 덮어쓴다', () => {
    const p = createProgress('p1', '고양이집사', 'male', 1000);
    backupPlayerProgress(db, { ...p, updatedAt: 2000 });
    putPlayerProgress(db, { ...p, bugeo: 7, updatedAt: 2000 });
    expect(getPlayerProgress(db, 'p1')?.bugeo).toBe(7);
  });
});

describe('이전 코드', () => {
  test('발급한 코드로 플레이어를 찾고, 재발급하면 옛 코드는 무효', () => {
    const first = issueTransferCode(db, 'p1', Math.random);
    expect(first).toMatch(/^[23456789A-HJKMNP-Z]{8}$/);
    expect(playerIdForTransferCode(db, first)).toBe('p1');
    const second = issueTransferCode(db, 'p1', Math.random);
    expect(second).not.toBe(first);
    expect(playerIdForTransferCode(db, first)).toBe(null);
    expect(playerIdForTransferCode(db, second)).toBe('p1');
  });

  test('다른 플레이어 코드와 겹치면 다시 뽑는다', () => {
    const taken = issueTransferCode(db, 'p1', seq(0));
    expect(taken).toBe('22222222');
    const next = issueTransferCode(db, 'p2', seq(0, 0, 0, 0, 0, 0, 0, 0, 0.99));
    expect(next).not.toBe(taken);
    expect(playerIdForTransferCode(db, taken)).toBe('p1');
    expect(playerIdForTransferCode(db, next)).toBe('p2');
  });

  test('deletePlayer는 백업과 코드를 함께 지운다', () => {
    backupPlayerProgress(db, createProgress('p1', '고양이집사', 'male', 1000));
    const code = issueTransferCode(db, 'p1', Math.random);
    deletePlayer(db, 'p1');
    expect(getPlayerProgress(db, 'p1')).toBe(null);
    expect(playerIdForTransferCode(db, code)).toBe(null);
  });
});
