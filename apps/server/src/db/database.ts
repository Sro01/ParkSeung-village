import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';

export type Db = Database.Database;

// 테이블을 바꿀 때는 새 CREATE를 덧붙이거나 ALTER를 더한다. 기존 문장은 고치지 않는다.
const MIGRATION = `
CREATE TABLE IF NOT EXISTS players (
  player_id TEXT PRIMARY KEY,
  progress TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS transfer_codes (
  code TEXT PRIMARY KEY,
  player_id TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS scores (
  game TEXT NOT NULL,
  day_key TEXT NOT NULL,
  player_id TEXT NOT NULL,
  nickname TEXT NOT NULL,
  score REAL NOT NULL,
  achieved_at INTEGER NOT NULL,
  PRIMARY KEY (game, day_key, player_id)
);
CREATE INDEX IF NOT EXISTS scores_player ON scores (player_id);
CREATE TABLE IF NOT EXISTS villages (
  code TEXT PRIMARY KEY,
  plays INTEGER NOT NULL DEFAULT 0,
  revealed_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS village_members (
  code TEXT NOT NULL,
  player_id TEXT NOT NULL,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (code, player_id)
);
CREATE INDEX IF NOT EXISTS village_members_player ON village_members (player_id);
CREATE TABLE IF NOT EXISTS village_houses (
  code TEXT NOT NULL,
  house INTEGER NOT NULL,
  player_id TEXT NOT NULL,
  claimed_at INTEGER NOT NULL,
  PRIMARY KEY (code, player_id)
);
CREATE INDEX IF NOT EXISTS village_houses_player ON village_houses (player_id);
CREATE TABLE IF NOT EXISTS village_snowmen (
  code TEXT PRIMARY KEY,
  snowmen TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS clone_matches (
  match_id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  winner_id TEXT,
  nickname TEXT,
  ended_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS clone_matches_winner ON clone_matches (winner_id);
`;

export function getDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.exec(MIGRATION);
  return db;
}
