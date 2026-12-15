import { beforeEach, describe, expect, test } from 'vitest';
import { getDb, type Db } from './database';
import { moveRankings, rankOf, recordScore, topRankings } from './rankings';

let db: Db;
beforeEach(() => {
  db = getDb(':memory:');
});

const DAY = '2026-12-16';

function submit(
  playerId: string,
  game: 'flee366' | 'findSeungjil',
  score: number,
  nowMs: number,
  dayKey = DAY,
) {
  recordScore(db, { playerId, nickname: `닉${playerId}`, game, score, dayKey, nowMs });
}

describe('랭킹 기록', () => {
  test('높을수록 좋은 게임: 최고 기록만 남고 더 나쁜 기록은 무시', () => {
    submit('a', 'flee366', 100, 1);
    submit('a', 'flee366', 50, 2);
    submit('b', 'flee366', 200, 3);
    expect(topRankings(db, { game: 'flee366', limit: 50 })).toEqual([
      { playerId: 'b', nickname: '닉b', score: 200, rank: 1 },
      { playerId: 'a', nickname: '닉a', score: 100, rank: 2 },
    ]);
  });

  test('낮을수록 좋은 게임(씅질이 찾기)은 작은 값이 위', () => {
    submit('a', 'findSeungjil', 30.5, 1);
    submit('a', 'findSeungjil', 40, 2);
    submit('b', 'findSeungjil', 12.25, 3);
    expect(
      topRankings(db, { game: 'findSeungjil', limit: 50 }).map((e) => [e.playerId, e.score]),
    ).toEqual([
      ['b', 12.25],
      ['a', 30.5],
    ]);
  });

  test('동점은 먼저 세운 기록이 위', () => {
    submit('late', 'flee366', 100, 20);
    submit('early', 'flee366', 100, 10);
    expect(topRankings(db, { game: 'flee366', limit: 50 }).map((e) => e.playerId)).toEqual([
      'early',
      'late',
    ]);
  });

  test('같은 기록을 다시 내도 처음 세운 시각이 유지된다', () => {
    submit('a', 'flee366', 100, 10);
    submit('b', 'flee366', 100, 20);
    submit('a', 'flee366', 100, 30);
    expect(topRankings(db, { game: 'flee366', limit: 50 }).map((e) => e.playerId)).toEqual([
      'a',
      'b',
    ]);
  });

  test('닉네임은 최근 제출한 것으로 바뀐다', () => {
    submit('a', 'flee366', 100, 1);
    recordScore(db, {
      playerId: 'a',
      nickname: '새이름',
      game: 'flee366',
      score: 1,
      dayKey: DAY,
      nowMs: 2,
    });
    expect(topRankings(db, { game: 'flee366', limit: 50 })[0]?.nickname).toBe('새이름');
  });

  test('limit으로 자르고, rankOf는 밖에 있어도 순위를 준다', () => {
    for (let i = 0; i < 60; i++) submit(`p${i}`, 'flee366', i, i);
    const top = topRankings(db, { game: 'flee366', limit: 50 });
    expect(top).toHaveLength(50);
    expect(top[0]).toMatchObject({ playerId: 'p59', rank: 1 });
    expect(rankOf(db, { game: 'flee366' }, 'p0')).toMatchObject({ playerId: 'p0', rank: 60 });
    expect(rankOf(db, { game: 'flee366' }, 'nobody')).toBe(null);
  });

  test('플레이어 범위 필터', () => {
    submit('a', 'flee366', 1, 1);
    submit('b', 'flee366', 2, 2);
    submit('c', 'flee366', 3, 3);
    const entries = topRankings(db, { game: 'flee366', playerIds: ['a', 'b'], limit: 50 });
    expect(entries.map((e) => [e.playerId, e.rank])).toEqual([
      ['b', 1],
      ['a', 2],
    ]);
    expect(rankOf(db, { game: 'flee366', playerIds: ['a', 'b'] }, 'a')?.rank).toBe(2);
  });

  test('일일 범위는 그날 기록만, 전체 범위는 모든 날의 최고', () => {
    submit('a', 'findSeungjil', 10, 1, '2026-12-15');
    submit('a', 'findSeungjil', 20, 2, DAY);
    submit('b', 'findSeungjil', 15, 3, DAY);
    expect(
      topRankings(db, { game: 'findSeungjil', dayKey: DAY, limit: 50 }).map((e) => [
        e.playerId,
        e.score,
      ]),
    ).toEqual([
      ['b', 15],
      ['a', 20],
    ]);
    expect(
      topRankings(db, { game: 'findSeungjil', limit: 50 }).map((e) => [e.playerId, e.score]),
    ).toEqual([
      ['a', 10],
      ['b', 15],
    ]);
  });
});

describe('랭킹 옮기기', () => {
  test('옛 ID 기록이 새 ID로 가고, 겹치면 더 좋은 기록을 남긴다', () => {
    submit('old', 'flee366', 300, 1);
    submit('new', 'flee366', 100, 2);
    submit('old', 'findSeungjil', 40, 3);
    submit('new', 'findSeungjil', 20, 4);
    submit('old', 'flee366', 5, 5, '2026-12-01');
    moveRankings(db, 'old', 'new');
    expect(rankOf(db, { game: 'flee366' }, 'old')).toBe(null);
    expect(rankOf(db, { game: 'flee366' }, 'new')?.score).toBe(300);
    expect(rankOf(db, { game: 'findSeungjil' }, 'new')?.score).toBe(20);
    expect(rankOf(db, { game: 'flee366', dayKey: '2026-12-01' }, 'new')?.score).toBe(5);
    expect(topRankings(db, { game: 'flee366', limit: 50 })).toHaveLength(1);
  });
});

test('옮길 때 같은 점수면 먼저 세운 기록의 시각을 남긴다', () => {
  submit('old', 'flee366', 100, 5);
  submit('new', 'flee366', 100, 20);
  submit('other', 'flee366', 100, 10);
  moveRankings(db, 'old', 'new');
  expect(topRankings(db, { game: 'flee366', limit: 50 }).map((e) => e.playerId)).toEqual([
    'new',
    'other',
  ]);
});
