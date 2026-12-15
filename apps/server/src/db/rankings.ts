import { MINIGAMES } from '@psv/shared';
import type { MinigameId } from '@psv/shared';
import type { Db } from './database';

// 전체 기간 기록은 day_key를 빈 문자열로 둔다. 그 밖의 행은 KST 하루 기록이다.
const ALL_TIME = '';

export interface RankingEntry {
  playerId: string;
  nickname: string;
  score: number;
  rank: number;
}

export interface RankingScope {
  game: MinigameId;
  // 없으면 전체 기간
  dayKey?: string;
  // 없으면 모든 플레이어
  playerIds?: readonly string[];
}

export interface ScoreRecord {
  playerId: string;
  nickname: string;
  game: MinigameId;
  score: number;
  dayKey: string;
  nowMs: number;
}

// 정렬을 하나의 SQL로 하려고 높을수록 좋은 게임은 점수에 -1을 곱해 오름차순으로 본다.
const direction = (game: MinigameId) => (MINIGAMES[game].higherIsBetter ? -1 : 1);

const UPSERT_BEST = `
INSERT INTO scores (game, day_key, player_id, nickname, score, achieved_at) VALUES (@game, @dayKey, @playerId, @nickname, @score, @nowMs)
ON CONFLICT (game, day_key, player_id) DO UPDATE SET score = excluded.score, achieved_at = excluded.achieved_at
WHERE excluded.score * @dir < scores.score * @dir
   OR (excluded.score = scores.score AND excluded.achieved_at < scores.achieved_at)`;

// 전체 기간과 그날 기록을 함께 갱신한다. 더 좋은 기록일 때만 점수·시각이 바뀐다.
export function recordScore(db: Db, r: ScoreRecord): void {
  const upsert = db.prepare(UPSERT_BEST);
  const rename = db.prepare<[string, string]>('UPDATE scores SET nickname = ? WHERE player_id = ?');
  db.transaction(() => {
    const params = { ...r, dir: direction(r.game) };
    upsert.run({ ...params, dayKey: ALL_TIME });
    upsert.run(params);
    rename.run(r.nickname, r.playerId);
  })();
}

interface RankedRow {
  player_id: string;
  nickname: string;
  score: number;
  rank: number;
}

const RANKED = `
WITH ranked AS (
  SELECT player_id, nickname, score,
    ROW_NUMBER() OVER (ORDER BY score * @dir, achieved_at, player_id) AS rank
  FROM scores
  WHERE game = @game AND day_key = @dayKey
    AND (@ids IS NULL OR player_id IN (SELECT value FROM json_each(@ids)))
)`;

function scopeParams(s: RankingScope) {
  return {
    game: s.game,
    dayKey: s.dayKey ?? ALL_TIME,
    dir: direction(s.game),
    ids: s.playerIds ? JSON.stringify(s.playerIds) : null,
  };
}

const toEntry = (r: RankedRow): RankingEntry => ({
  playerId: r.player_id,
  nickname: r.nickname,
  score: r.score,
  rank: r.rank,
});

// 플레이어당 최고 기록 1개, 동점은 먼저 세운 기록이 위.
export function topRankings(db: Db, s: RankingScope & { limit: number }): RankingEntry[] {
  return db
    .prepare<[object], RankedRow>(
      `${RANKED} SELECT * FROM ranked WHERE rank <= @limit ORDER BY rank`,
    )
    .all({ ...scopeParams(s), limit: s.limit })
    .map(toEntry);
}

export function rankOf(db: Db, s: RankingScope, playerId: string): RankingEntry | null {
  const row = db
    .prepare<[object], RankedRow>(`${RANKED} SELECT * FROM ranked WHERE player_id = @playerId`)
    .get({ ...scopeParams(s), playerId });
  return row ? toEntry(row) : null;
}

// 이전 코드로 ID가 합쳐질 때 옛 ID의 기록을 옮긴다. 겹치는 게임·날은 더 좋은(같으면 먼저 세운) 기록을 남긴다.
export function moveRankings(db: Db, fromId: string, toId: string): void {
  const rows = db
    .prepare<
      [string],
      { game: MinigameId; day_key: string; nickname: string; score: number; achieved_at: number }
    >('SELECT game, day_key, nickname, score, achieved_at FROM scores WHERE player_id = ?')
    .all(fromId);
  const upsert = db.prepare(UPSERT_BEST);
  db.transaction(() => {
    for (const r of rows) {
      upsert.run({
        game: r.game,
        dayKey: r.day_key,
        playerId: toId,
        nickname: r.nickname,
        score: r.score,
        nowMs: r.achieved_at,
        dir: direction(r.game),
      });
    }
    db.prepare<[string]>('DELETE FROM scores WHERE player_id = ?').run(fromId);
  })();
}
