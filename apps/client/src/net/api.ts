import type { MinigameId, PlayerProgress } from '@psv/shared';
import { z } from 'zod';
import { playerProgressSchema } from '@/persistence/localProgress';

export type ApiError = 'INVALID_CODE' | 'NO_VILLAGE' | 'BAD_REQUEST' | 'SERVER' | 'NETWORK';
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

export type RankingScope = 'global' | 'friends';
/** today = KST 오늘 하루 랭킹(씅질이 찾기 일일 랭킹) */
export type RankingPeriod = 'all' | 'today';

export interface ScoreSubmission {
  playerId: string;
  nickname: string;
  game: MinigameId;
  score: number;
  durationMs: number;
  villageCode?: string;
}

const REQUEST_TIMEOUT_MS = 8000;
const SERVER_ERRORS: readonly ApiError[] = ['INVALID_CODE', 'NO_VILLAGE'];

const okSchema = z.object({ ok: z.literal(true) });
const codeSchema = z.object({ code: z.string() });
const transferSchema = z.object({ progress: playerProgressSchema });
const villageSchema = z.object({
  code: z.string(),
  plays: z.number(),
  revealedAt: z.number().nullable(),
});
const scoreResultSchema = z.object({
  accepted: z.boolean(),
  rankGlobal: z.number().optional(),
  village: z
    .object({
      plays: z.number(),
      revealedNow: z.boolean(),
      decorationIndex: z.number().nullable(),
    })
    .optional(),
});
const rankingEntrySchema = z.object({
  nickname: z.string(),
  playerId: z.string(),
  score: z.number(),
  rank: z.number(),
});
const rankingsSchema = z.object({
  entries: z.array(rankingEntrySchema),
  me: rankingEntrySchema.nullish(),
});
const errorBodySchema = z.object({ error: z.string() });

export type VillageInfo = z.infer<typeof villageSchema>;
export type ScoreResult = z.infer<typeof scoreResultSchema>;
export type RankingEntry = z.infer<typeof rankingEntrySchema>;
export type Rankings = z.infer<typeof rankingsSchema>;

export function serverUrl(): string {
  // 개발 중에는 같은 와이파이의 폰에서도 붙도록 페이지를 연 호스트의 서버 포트로 간다
  return import.meta.env.VITE_SERVER_URL ?? `http://${location.hostname}:2567`;
}

function errorFor(status: number, body: unknown): ApiError {
  const parsed = errorBodySchema.safeParse(body);
  const known = parsed.success && SERVER_ERRORS.find((e) => e === parsed.data.error);
  if (known) return known;
  return status >= 400 && status < 500 ? 'BAD_REQUEST' : 'SERVER';
}

async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  init?: { method: 'POST'; body: unknown },
): Promise<ApiResult<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${serverUrl()}${path}`, {
      method: init?.method ?? 'GET',
      headers: init ? { 'Content-Type': 'application/json' } : undefined,
      body: init ? JSON.stringify(init.body) : undefined,
      signal: controller.signal,
    });
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, error: errorFor(res.status, body) };
    const parsed = schema.safeParse(body);
    return parsed.success ? { ok: true, data: parsed.data } : { ok: false, error: 'SERVER' };
  } catch {
    return { ok: false, error: 'NETWORK' };
  } finally {
    clearTimeout(timer);
  }
}

const post = <T>(path: string, schema: z.ZodType<T>, body: unknown) =>
  request(path, schema, { method: 'POST', body });

export const api = {
  backupProgress: (progress: PlayerProgress) =>
    post('/api/players', okSchema, { playerId: progress.playerId, progress }),

  // 탭이 닫히는 순간에도 요청이 끝까지 가도록 keepalive로 보내고 결과는 기다리지 않는다
  sendBackupKeepalive(progress: PlayerProgress): void {
    try {
      void fetch(`${serverUrl()}/api/players`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId: progress.playerId, progress }),
        keepalive: true,
      }).catch(() => undefined);
    } catch {
      // keepalive 본문 한도(64KB)를 넘거나 막힌 경우 다음 실행 때 다시 백업한다
    }
  },

  issueTransferCode: (playerId: string) =>
    post(`/api/players/${encodeURIComponent(playerId)}/transfer-code`, codeSchema, {}),

  transfer: async (code: string, localProgress?: PlayerProgress) => {
    const res = await post('/api/transfer', transferSchema, { code, localProgress });
    return res.ok ? { ok: true as const, data: res.data.progress } : res;
  },

  createVillage: (playerId: string) => post('/api/villages', codeSchema, { playerId }),

  getVillage: (code: string) => request(`/api/villages/${encodeURIComponent(code)}`, villageSchema),

  submitScore: (score: ScoreSubmission) => post('/api/scores', scoreResultSchema, score),

  getRankings: (
    game: MinigameId,
    scope: RankingScope,
    playerId: string,
    period: RankingPeriod = 'all',
  ) => {
    const query = new URLSearchParams({ scope, playerId });
    if (period !== 'all') query.set('period', period);
    return request(`/api/rankings/${game}?${query.toString()}`, rankingsSchema);
  },
};
