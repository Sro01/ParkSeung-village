import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { createProgress } from '@psv/shared';
import { beforeEach, describe, expect, test } from 'vitest';
import { finishCloneMatch, moveWins, winRankings, winsOf } from './cloneMatches';
import { getDb, type Db } from './database';
import { putPlayerProgress } from './players';
import { createVillage, getVillage } from './villages';

let db: Db;
let code: string;
beforeEach(() => {
  db = getDb(':memory:');
  code = createVillage(db, 'p1', 1, Math.random);
});

const win = (matchId: string, playerId: string, nowMs: number, nickname = `주민${playerId}`) =>
  finishCloneMatch(db, { matchId, code, winner: { playerId, nickname }, nowMs });
const board = () =>
  winRankings(db, { limit: 50 }).entries.map((e) => [e.playerId, e.score, e.rank]);

describe('판 기록', () => {
  test('이길 때마다 승수와 발전도가 쌓이고, 같은 판은 몇 번 불러도 한 번만', () => {
    expect(win('m1', 'p1', 10)).toEqual({
      village: { plays: 1, revealedNow: false, decorationIndex: 0 },
    });
    expect(win('m1', 'p1', 11)).toBeNull();
    expect(win('m1', 'p2', 12)).toBeNull();
    expect(win('m2', 'p1', 20)).toMatchObject({ village: { plays: 2 } });
    expect([winsOf(db, 'p1'), winsOf(db, 'p2')]).toEqual([2, 0]);
    expect(getVillage(db, code)?.plays).toBe(2);
  });

  test('무승부는 승수 없이 발전도만, 없는 마을은 승수만', () => {
    expect(finishCloneMatch(db, { matchId: 'm1', code, winner: null, nowMs: 1 })).toMatchObject({
      village: { plays: 1 },
    });
    expect(board()).toEqual([]);
    const winner = { playerId: 'p1', nickname: '주민' };
    expect(finishCloneMatch(db, { matchId: 'm2', code: 'ZZZZZZ', winner, nowMs: 2 })).toEqual({
      village: null,
    });
    expect(winsOf(db, 'p1')).toBe(1);
  });

  test('발전도를 못 올리면 승리도 남지 않아 같은 판으로 다시 부를 수 있다', () => {
    db.exec("CREATE TRIGGER stop BEFORE UPDATE ON villages BEGIN SELECT RAISE(ABORT, 'x'); END");
    expect(() => win('m1', 'p1', 1)).toThrow();
    expect(winsOf(db, 'p1')).toBe(0);
    db.exec('DROP TRIGGER stop');
    expect(win('m1', 'p1', 2)).not.toBeNull();
  });
});

describe('승수 랭킹', () => {
  test('승수가 많은 순, 같으면 그 승수에 먼저 도달한 사람이 위', () => {
    win('m1', 'late', 10);
    win('m2', 'early', 20);
    win('m3', 'early', 30);
    win('m4', 'late', 40);
    win('m5', 'one', 1);
    expect(board()).toEqual([
      ['early', 2, 1],
      ['late', 2, 2],
      ['one', 1, 3],
    ]);
  });

  test('상위만 자르고 내 순위는 밖이어도 준다. 범위를 주면 그 안에서 매긴다', () => {
    win('m1', 'a', 1);
    win('m2', 'a', 2);
    win('m3', 'b', 3);
    win('m4', 'c', 4);
    const top = winRankings(db, { limit: 1, playerId: 'c' });
    expect(top.entries.map((e) => e.playerId)).toEqual(['a']);
    expect(top.me).toMatchObject({ score: 1, rank: 3 });
    expect(winRankings(db, { limit: 5, playerIds: ['b', 'c'], playerId: 'c' }).me?.rank).toBe(2);
    expect(winRankings(db, { limit: 5, playerId: 'nobody' }).me).toBeNull();
  });

  test('닉네임은 저장된 진행의 지금 이름, 없으면 마지막으로 이겼을 때의 이름', () => {
    win('m1', 'p1', 1, '첫이름');
    win('m2', 'p1', 2, '둘째이름');
    const name = () => winRankings(db, { limit: 1 }).entries[0]?.nickname;
    expect(name()).toBe('둘째이름');
    putPlayerProgress(db, createProgress('p1', '바꾼이름', 'female', 3));
    expect(name()).toBe('바꾼이름');
    const padded = `바꾼이름${'\u3000'.repeat(18_000)}`;
    putPlayerProgress(db, createProgress('p1', padded, 'female', 4));
    expect(name()).toBe('바꾼이름');
  });
});

test('합치기: 두 기기의 승수가 더해지고 다시 불러도, 자기 자신이어도 그대로. 도달 시각은 마지막 승리', () => {
  win('m1', 'old', 10);
  win('m2', 'new', 20);
  win('m3', 'rival', 5);
  win('m4', 'rival', 15);
  moveWins(db, 'old', 'new');
  moveWins(db, 'old', 'new');
  moveWins(db, 'new', 'new');
  expect(board()).toEqual([
    ['rival', 2, 1],
    ['new', 2, 2],
  ]);
  // 합친 뒤에 같은 판이 다시 와도 늘지 않는다
  expect(win('m1', 'old', 30)).toBeNull();
  expect([winsOf(db, 'old'), winsOf(db, 'new')]).toEqual([0, 2]);
});

test('승수 테이블이 없던 DB 파일을 열면 있던 기록은 그대로고 테이블만 더해진다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'psv-db-'));
  try {
    const path = join(dir, 'psv.sqlite');
    const old = new Database(path);
    old.exec(`
      CREATE TABLE scores (game TEXT NOT NULL, day_key TEXT NOT NULL, player_id TEXT NOT NULL,
        nickname TEXT NOT NULL, score REAL NOT NULL, achieved_at INTEGER NOT NULL,
        PRIMARY KEY (game, day_key, player_id));
      CREATE TABLE villages (code TEXT PRIMARY KEY, plays INTEGER NOT NULL DEFAULT 0,
        revealed_at INTEGER, created_at INTEGER NOT NULL);
      INSERT INTO scores VALUES ('flee366', '', 'p1', '주민', 77, 1);
      INSERT INTO villages VALUES ('ABC234', 9, NULL, 1);`);
    old.close();
    const opened = getDb(path);
    expect(opened.prepare('SELECT score FROM scores').all()).toEqual([{ score: 77 }]);
    const winner = { playerId: 'p1', nickname: '주민' };
    expect(
      finishCloneMatch(opened, { matchId: 'm1', code: 'ABC234', winner, nowMs: 2 }),
    ).toMatchObject({ village: { plays: 10, revealedNow: true } });
    opened.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
