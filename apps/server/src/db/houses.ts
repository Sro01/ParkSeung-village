import { canClaimHouse } from '@psv/game-core';
import { MAPS } from '@psv/shared';
import { homeIdOf } from '../homeId';
import type { Db } from './database';

// 맵에 없는 집 번호가 저장돼 있으면 자리가 없는 것으로 본다(다시 고르면 덮어쓴다)
const onMap = (row: { house: number }) => MAPS.parkseung.houses[row.house] !== undefined;

/** 그 마을 집에 자리를 잡은 사람들(먼저 잡은 순서) */
export function villageHouses(db: Db, code: string): { playerId: string; house: number }[] {
  return db
    .prepare<[string], { playerId: string; house: number }>(
      `SELECT player_id AS playerId, house FROM village_houses WHERE code = ?
       ORDER BY claimed_at, player_id`,
    )
    .all(code)
    .filter(onMap);
}

/** 그 사람의 자리: 마을 코드 → 집 번호 */
export function housesOf(db: Db, playerId: string): Map<string, number> {
  const rows = db
    .prepare<[string], { code: string; house: number }>(
      'SELECT code, house FROM village_houses WHERE player_id = ?',
    )
    .all(playerId);
  return new Map(rows.filter(onMap).map((r) => [r.code, r.house]));
}

/** 자리를 잡거나 옮긴다. 자리 규칙에 어긋나면 아무것도 바꾸지 않고 false */
export function claimHouse(
  db: Db,
  code: string,
  playerId: string,
  house: number,
  nowMs: number,
): boolean {
  return db.transaction(() => {
    const taken = villageHouses(db, code).map((r) => ({
      homeId: homeIdOf(r.playerId),
      house: r.house,
    }));
    if (!canClaimHouse(taken, homeIdOf(playerId), house)) return false;
    db.prepare<[string, number, string, number]>(
      `INSERT INTO village_houses (code, house, player_id, claimed_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (code, player_id) DO UPDATE
       SET house = excluded.house, claimed_at = excluded.claimed_at
       WHERE house != excluded.house`,
    ).run(code, house, playerId, nowMs);
    return true;
  })();
}

/** 같은 마을에 둘 다 자리가 있으면 받는 쪽 것을 남긴다 */
export function moveHouses(db: Db, fromId: string, toId: string): void {
  db.transaction(() => {
    db.prepare<[string, string]>(
      `INSERT INTO village_houses (code, house, player_id, claimed_at)
       SELECT code, house, ?, claimed_at FROM village_houses WHERE player_id = ?
       ON CONFLICT (code, player_id) DO NOTHING`,
    ).run(toId, fromId);
    db.prepare<[string]>('DELETE FROM village_houses WHERE player_id = ?').run(fromId);
  })();
}
