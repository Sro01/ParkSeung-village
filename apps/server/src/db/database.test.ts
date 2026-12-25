import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { getDb } from './database';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('getDb', () => {
  test('없는 디렉터리를 만들고 WAL로 연다', () => {
    const dir = mkdtempSync(join(tmpdir(), 'psv-db-'));
    dirs.push(dir);
    const db = getDb(join(dir, 'nested', 'psv.sqlite'));
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
    db.close();
  });

  test('마이그레이션은 여러 번 열어도 안전하고 테이블을 모두 만든다', () => {
    const dir = mkdtempSync(join(tmpdir(), 'psv-db-'));
    dirs.push(dir);
    const path = join(dir, 'psv.sqlite');
    getDb(path).close();
    const db = getDb(path);
    const tables = db
      .prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((r) => r.name);
    expect(tables).toEqual(
      expect.arrayContaining([
        'players',
        'transfer_codes',
        'scores',
        'villages',
        'village_members',
        'village_houses',
        'village_snowmen',
      ]),
    );
    db.close();
  });
});
