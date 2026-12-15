import { generateCode, playerProgressSchema, TRANSFER_CODE_LENGTH } from '@psv/shared';
import type { PlayerProgress } from '@psv/shared';
import type { Db } from './database';

export function getPlayerProgress(db: Db, playerId: string): PlayerProgress | null {
  const row = db
    .prepare<[string], { progress: string }>('SELECT progress FROM players WHERE player_id = ?')
    .get(playerId);
  if (!row) return null;
  const parsed = playerProgressSchema.safeParse(JSON.parse(row.progress));
  return parsed.success ? parsed.data : null;
}

// 저장된 것보다 updatedAt이 최신일 때만 바꾼다. 바꿨으면 true.
export function backupPlayerProgress(db: Db, p: PlayerProgress): boolean {
  const result = db
    .prepare<[string, string, number]>(
      `INSERT INTO players (player_id, progress, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (player_id) DO UPDATE SET progress = excluded.progress, updated_at = excluded.updated_at
       WHERE excluded.updated_at > players.updated_at`,
    )
    .run(p.playerId, JSON.stringify(p), p.updatedAt);
  return result.changes > 0;
}

export function putPlayerProgress(db: Db, p: PlayerProgress): void {
  db.prepare<[string, string, number]>(
    `INSERT INTO players (player_id, progress, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (player_id) DO UPDATE SET progress = excluded.progress, updated_at = excluded.updated_at`,
  ).run(p.playerId, JSON.stringify(p), p.updatedAt);
}

export function deletePlayer(db: Db, playerId: string): void {
  db.prepare<[string]>('DELETE FROM players WHERE player_id = ?').run(playerId);
  db.prepare<[string]>('DELETE FROM transfer_codes WHERE player_id = ?').run(playerId);
}

// 플레이어당 유효한 코드는 하나다. 새로 뽑으면 이전 코드는 사라진다.
export function issueTransferCode(db: Db, playerId: string, rand: () => number): string {
  const remove = db.prepare<[string]>('DELETE FROM transfer_codes WHERE player_id = ?');
  const insert = db.prepare<[string, string, number]>(
    'INSERT OR IGNORE INTO transfer_codes (code, player_id, created_at) VALUES (?, ?, ?)',
  );
  return db.transaction(() => {
    remove.run(playerId);
    for (;;) {
      const code = generateCode(TRANSFER_CODE_LENGTH, rand);
      if (insert.run(code, playerId, Date.now()).changes > 0) return code;
    }
  })();
}

export function playerIdForTransferCode(db: Db, code: string): string | null {
  const row = db
    .prepare<[string], { player_id: string }>('SELECT player_id FROM transfer_codes WHERE code = ?')
    .get(code);
  return row?.player_id ?? null;
}
