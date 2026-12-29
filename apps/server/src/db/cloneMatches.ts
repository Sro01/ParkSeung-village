import type { VillagePlay } from '@psv/shared';
import type { Db } from './database';
import { getPlayerProgress } from './players';
import type { RankingEntry } from './rankings';
import { addVillagePlay } from './villages';

/** 끝난 판을 한 번만 기록한다: 이긴 사람 +1승, 그 마을 발전도 +1. 이미 기록한 판이면 null, village가 null이면 없는 마을 */
export function finishCloneMatch(
  db: Db,
  match: {
    matchId: string;
    code: string;
    /** 무승부면 null */
    winner: { playerId: string; nickname: string } | null;
    nowMs: number;
  },
): { village: VillagePlay | null } | null {
  const insert = db.prepare<[string, string, string | null, string | null, number]>(
    `INSERT INTO clone_matches (match_id, code, winner_id, nickname, ended_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (match_id) DO NOTHING`,
  );
  return db.transaction(() => {
    const { matchId, code, winner, nowMs } = match;
    const added = insert.run(
      matchId,
      code,
      winner?.playerId ?? null,
      winner?.nickname ?? null,
      nowMs,
    );
    return added.changes === 0 ? null : { village: addVillagePlay(db, code, nowMs) };
  })();
}

export function winsOf(db: Db, playerId: string): number {
  const row = db
    .prepare<[string], { wins: number }>(
      'SELECT COUNT(*) AS wins FROM clone_matches WHERE winner_id = ?',
    )
    .get(playerId);
  return row?.wins ?? 0;
}

// 동점은 그 승수에 먼저 도달한(마지막 승리가 이른) 사람이 위다. 합친 사람은 두 기기의 승리를 시간순으로 이은 것과 같다.
const RANKED = `
WITH wins AS (
  SELECT winner_id, nickname, COUNT(*) AS score, MAX(ended_at) AS reached_at
  FROM clone_matches
  WHERE winner_id IS NOT NULL
    AND (@ids IS NULL OR winner_id IN (SELECT value FROM json_each(@ids)))
  GROUP BY winner_id
), ranked AS (
  SELECT winner_id AS playerId, nickname, score,
    ROW_NUMBER() OVER (ORDER BY score DESC, reached_at, winner_id) AS rank
  FROM wins
)
SELECT * FROM ranked WHERE rank <= @limit OR playerId = @playerId ORDER BY rank`;

/** 누적 승수 랭킹 상위 limit명과 playerId의 순위(이긴 적이 없으면 null) */
export function winRankings(
  db: Db,
  scope: {
    playerId?: string;
    /** 없으면 모든 플레이어 */
    playerIds?: readonly string[];
    limit: number;
  },
): { entries: RankingEntry[]; me: RankingEntry | null } {
  const rows = db
    .prepare<[object], RankingEntry>(RANKED)
    .all({
      ids: scope.playerIds ? JSON.stringify(scope.playerIds) : null,
      playerId: scope.playerId ?? null,
      limit: scope.limit,
    })
    // 승리 때 이름만 쓰면 이름을 바꿔도 다음에 이길 때까지 옛 이름이 보인다. 예전에 저장된 이름은 앞뒤 빈칸이 남아 있을 수 있다
    .map((r) => ({
      ...r,
      nickname: (getPlayerProgress(db, r.playerId)?.nickname ?? r.nickname).trim(),
    }));
  return {
    entries: rows.filter((r) => r.rank <= scope.limit),
    me: rows.find((r) => r.playerId === scope.playerId) ?? null,
  };
}

/** 이전 코드로 ID가 합쳐질 때 옛 ID의 승리를 옮긴다. 한 판이 한 줄이라 승수는 저절로 더해지고, 다시 불러도 늘지 않는다 */
export function moveWins(db: Db, fromId: string, toId: string): void {
  db.prepare<[string, string]>('UPDATE clone_matches SET winner_id = ? WHERE winner_id = ?').run(
    toId,
    fromId,
  );
}
