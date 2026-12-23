import {
  backupResponseSchema,
  codeResponseSchema,
  errorBodySchema,
  homesSchema,
  HTTP_ERRORS,
  rankingsSchema,
  scoreResultSchema,
  transferResponseSchema,
  villageInfoSchema,
  type HttpError,
  type MinigameId,
  type PlayerProgress,
  type RankingPeriod,
  type RankingScope,
  type ScoreSubmission,
} from '@psv/shared';
import type { z } from 'zod';

export type {
  RankingEntry,
  RankingPeriod,
  RankingScope,
  Rankings,
  ScoreResult,
  ScoreSubmission,
  VillageInfo,
} from '@psv/shared';

/** 서버가 본문 `{error}`로 알려 준 값(`HTTP_ERRORS`) 또는 연결 실패·시간 초과 */
export type ApiError = HttpError | 'NETWORK';
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

const REQUEST_TIMEOUT_MS = 8000;

export function serverUrl(): string {
  // 개발 중에는 같은 와이파이의 폰에서도 붙도록 페이지를 연 호스트의 서버 포트로 간다
  return import.meta.env.VITE_SERVER_URL ?? `http://${location.hostname}:2567`;
}

function errorFor(status: number, body: unknown): ApiError {
  const parsed = errorBodySchema.safeParse(body);
  const known = parsed.success && HTTP_ERRORS.find((e) => e === parsed.data.error);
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
  /** 성공하면 서버에 저장된 것과 병합한 진행(`{ok: true, progress}`)을 돌려준다 */
  backupProgress: (progress: PlayerProgress) =>
    post('/api/players', backupResponseSchema, { playerId: progress.playerId, progress }),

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
    post(`/api/players/${encodeURIComponent(playerId)}/transfer-code`, codeResponseSchema, {}),

  transfer: async (code: string, localProgress?: PlayerProgress) => {
    const res = await post('/api/transfer', transferResponseSchema, { code, localProgress });
    return res.ok ? { ok: true as const, data: res.data.progress } : res;
  },

  createVillage: (playerId: string) => post('/api/villages', codeResponseSchema, { playerId }),

  getVillage: (code: string) =>
    request(`/api/villages/${encodeURIComponent(code)}`, villageInfoSchema),

  /** 101동이 열린 마을의 집 목록 */
  homes: (code: string, playerId: string) => {
    const query = new URLSearchParams({ playerId });
    return request(
      `/api/villages/${encodeURIComponent(code)}/homes?${query.toString()}`,
      homesSchema,
    );
  },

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
