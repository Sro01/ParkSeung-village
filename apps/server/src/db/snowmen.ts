import { ROLL_MAX_RADIUS, SNOWMAN_MAX_BALLS, snowmanLookSchema } from '@psv/shared';
import { z } from 'zod';
import type { Db } from './database';

const savedSnowmanSchema = snowmanLookSchema.extend({
  id: z.string(),
  x: z.number(),
  z: z.number(),
  ry: z.number(),
  balls: z.array(z.number().positive().max(ROLL_MAX_RADIUS)).min(1).max(SNOWMAN_MAX_BALLS),
  /** 만든 사람들(굴린 순서). playerId는 비밀이라 방 상태에는 싣지 않는다 */
  makers: z.array(z.object({ playerId: z.string(), nickname: z.string() })),
});
export type SavedSnowman = z.infer<typeof savedSnowmanSchema>;
export type SnowmanMaker = SavedSnowman['makers'][number];

/** 그 마을의 눈사람(오래된 것부터). 읽을 수 없는 것은 버린다 */
export function villageSnowmen(db: Db, code: string): SavedSnowman[] {
  const row = db
    .prepare<[string], { snowmen: string }>('SELECT snowmen FROM village_snowmen WHERE code = ?')
    .get(code);
  return row ? parseSnowmen(row.snowmen) : [];
}

function parseSnowmen(json: string): SavedSnowman[] {
  return z
    .array(z.unknown())
    .parse(JSON.parse(json))
    .flatMap((raw) => {
      const parsed = savedSnowmanSchema.safeParse(raw);
      return parsed.success ? [parsed.data] : [];
    });
}

export function saveVillageSnowmen(db: Db, code: string, snowmen: readonly SavedSnowman[]): void {
  db.prepare<[string, string]>(
    `INSERT INTO village_snowmen (code, snowmen) VALUES (?, ?)
     ON CONFLICT (code) DO UPDATE SET snowmen = excluded.snowmen`,
  ).run(code, JSON.stringify(snowmen));
}

/** 만든 사람을 옮긴 목록. 둘이 함께 만들었으면 하나로 합친다 */
export function mergeMakers(
  makers: readonly SnowmanMaker[],
  fromId: string,
  toId: string,
): SnowmanMaker[] {
  const moved = makers.map((m) => (m.playerId === fromId ? { ...m, playerId: toId } : m));
  return moved.filter((m, i) => moved.findIndex((o) => o.playerId === m.playerId) === i);
}

export function moveSnowmen(db: Db, fromId: string, toId: string): void {
  db.transaction(() => {
    const rows = db
      .prepare<[string], { code: string; snowmen: string }>(
        'SELECT code, snowmen FROM village_snowmen WHERE instr(snowmen, ?) > 0',
      )
      .all(JSON.stringify(fromId));
    for (const { code, snowmen } of rows) {
      const moved = parseSnowmen(snowmen).map((s) => ({
        ...s,
        makers: mergeMakers(s.makers, fromId, toId),
      }));
      saveVillageSnowmen(db, code, moved);
    }
  })();
}
