import { recordPlay, type VillageProgress } from '@psv/game-core';
import { generateCode, VILLAGE_CODE_LENGTH, type VillagePlay } from '@psv/shared';
import type { Db } from './database';

export interface Village extends VillageProgress {
  code: string;
  createdAt: number;
}

interface VillageRow {
  code: string;
  plays: number;
  revealed_at: number | null;
  created_at: number;
}

// 코드가 겹치면 다시 뽑는다. 만든 사람은 바로 구성원이 된다.
export function createVillage(
  db: Db,
  creatorId: string,
  nowMs: number,
  rand: () => number,
): string {
  const insert = db.prepare<[string, number]>(
    'INSERT OR IGNORE INTO villages (code, plays, revealed_at, created_at) VALUES (?, 0, NULL, ?)',
  );
  return db.transaction(() => {
    for (;;) {
      const code = generateCode(VILLAGE_CODE_LENGTH, rand);
      if (insert.run(code, nowMs).changes > 0) {
        addVillageMember(db, code, creatorId, nowMs);
        return code;
      }
    }
  })();
}

export function getVillage(db: Db, code: string): Village | null {
  const row = db
    .prepare<[string], VillageRow>(
      'SELECT code, plays, revealed_at, created_at FROM villages WHERE code = ?',
    )
    .get(code);
  if (!row) return null;
  return {
    code: row.code,
    plays: row.plays,
    revealedAt: row.revealed_at,
    createdAt: row.created_at,
  };
}

export function saveVillageProgress(db: Db, code: string, v: VillageProgress): void {
  db.prepare<[number, number | null, string]>(
    'UPDATE villages SET plays = ?, revealed_at = ? WHERE code = ?',
  ).run(v.plays, v.revealedAt, code);
}

// 마을 발전도를 한 판 올리는 곳은 이 함수 하나다. 없는 마을이면 null.
// 읽고 더하고 쓰기를 한 트랜잭션으로 묶어, 같은 마을에 동시에 온 판도 하나씩 쌓이고 반전은 한 번만 난다.
export function addVillagePlay(db: Db, code: string, nowMs: number): VillagePlay | null {
  return db.transaction(() => {
    const village = getVillage(db, code);
    if (!village) return null;
    const result = recordPlay(village, nowMs);
    saveVillageProgress(db, code, result.next);
    return {
      plays: result.next.plays,
      revealedNow: result.revealedNow,
      decorationIndex: result.decorationIndex,
    };
  })();
}

// 다시 들어오면 마지막으로 들어온 시각만 바뀐다.
export function addVillageMember(db: Db, code: string, playerId: string, nowMs: number): void {
  db.prepare<[string, string, number]>(
    `INSERT INTO village_members (code, player_id, joined_at) VALUES (?, ?, ?)
     ON CONFLICT (code, player_id) DO UPDATE SET joined_at = excluded.joined_at`,
  ).run(code, playerId, nowMs);
}

export function isVillageMember(db: Db, code: string, playerId: string): boolean {
  return (
    db
      .prepare<[string, string], { one: number }>(
        'SELECT 1 AS one FROM village_members WHERE code = ? AND player_id = ?',
      )
      .get(code, playerId) !== undefined
  );
}

export function villageCodesOf(db: Db, playerId: string): string[] {
  return db
    .prepare<[string], { code: string }>(
      'SELECT code FROM village_members WHERE player_id = ? ORDER BY joined_at DESC',
    )
    .all(playerId)
    .map((r) => r.code);
}

// 친구 랭킹의 범위: 내가 들어간 마을을 하나라도 함께 들어간 플레이어들과 나.
export function friendIdsOf(db: Db, playerId: string): string[] {
  const others = db
    .prepare<[string], { player_id: string }>(
      `SELECT DISTINCT other.player_id FROM village_members AS mine
       JOIN village_members AS other ON other.code = mine.code
       WHERE mine.player_id = ?`,
    )
    .all(playerId)
    .map((r) => r.player_id);
  return [...new Set([playerId, ...others])];
}

export function moveVillageMemberships(db: Db, fromId: string, toId: string): void {
  db.transaction(() => {
    db.prepare<[string, string]>(
      `INSERT INTO village_members (code, player_id, joined_at)
       SELECT code, ?, joined_at FROM village_members WHERE player_id = ?
       ON CONFLICT (code, player_id) DO UPDATE SET joined_at = max(joined_at, excluded.joined_at)`,
    ).run(toId, fromId);
    db.prepare<[string]>('DELETE FROM village_members WHERE player_id = ?').run(fromId);
  })();
}
