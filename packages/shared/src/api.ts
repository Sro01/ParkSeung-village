import { z } from 'zod';
import { MINIGAME_IDS } from './ids';
import { playerProgressSchema } from './progress';

// REST 계약(요청·응답 모양, 오류 코드). 서버 routes와 클라이언트 net/api가 함께 쓴다.

export const playerIdSchema = z.string().min(1).max(64);
/** 사람이 입력한 코드(마을·이전). 소문자·하이픈·공백을 허용하고 정규화는 받는 쪽이 한다 */
export const codeInputSchema = z.string().max(32);

/** 집 주인을 가리키는 공개 id(서버가 playerId로 만든 되돌릴 수 없는 값) */
export const homeIdSchema = z.string().regex(/^[0-9a-f]{16}$/);

/** HTTP 오류 응답 `{error}`의 값 */
export const HTTP_ERRORS = [
  'BAD_REQUEST',
  'NOT_FOUND',
  'NO_PLAYER',
  'INVALID_CODE',
  'NO_VILLAGE',
  'RATE_LIMITED',
  'SERVER',
] as const;
export type HttpError = (typeof HTTP_ERRORS)[number];

export const errorBodySchema = z.object({ error: z.string() });

/** POST /api/players */
export const backupRequestSchema = z.object({
  playerId: playerIdSchema,
  progress: playerProgressSchema,
});
/** 서버에 저장된 진행과 병합한 결과(`mergeBackup`) */
export const backupResponseSchema = z.object({
  ok: z.literal(true),
  progress: playerProgressSchema,
});

/** POST /api/players/:id/transfer-code(본문 `{}`), POST /api/villages 응답 */
export const codeResponseSchema = z.object({ code: z.string() });

/** POST /api/transfer */
export const transferRequestSchema = z.object({
  code: codeInputSchema,
  localProgress: playerProgressSchema.optional(),
});
export const transferResponseSchema = z.object({ progress: playerProgressSchema });

/** POST /api/villages */
export const createVillageRequestSchema = z.object({ playerId: playerIdSchema });

/** GET /api/villages/:code */
export const villageInfoSchema = z.object({
  code: z.string(),
  plays: z.number(),
  revealedAt: z.number().nullable(),
});
export type VillageInfo = z.infer<typeof villageInfoSchema>;

/** GET /api/villages/:code/homes?playerId= — 101동이 열린 마을 주민의 집 목록 */
export const homesQuerySchema = z.object({ playerId: playerIdSchema });
export const homeSchema = z.object({
  homeId: homeIdSchema,
  nickname: z.string(),
  mine: z.boolean(),
  /** 지금 그 집에 있는 사람 수 */
  visitors: z.number(),
});
export type Home = z.infer<typeof homeSchema>;
export const homesSchema = z.object({ homes: z.array(homeSchema) });

/** 마을 발전도가 한 판 늘었다는 알림(점수 응답과 열린 방 반영이 같은 모양을 쓴다) */
export const villagePlaySchema = z.object({
  plays: z.number(),
  revealedNow: z.boolean(),
  decorationIndex: z.number().nullable(),
});
export type VillagePlay = z.infer<typeof villagePlaySchema>;

/** POST /api/scores */
export const scoreRequestSchema = z.object({
  playerId: playerIdSchema,
  nickname: z.string().max(64),
  game: z.enum(MINIGAME_IDS),
  score: z.number(),
  durationMs: z.number(),
  villageCode: codeInputSchema.optional(),
});
export type ScoreSubmission = z.input<typeof scoreRequestSchema>;
export const scoreResultSchema = z.object({
  accepted: z.boolean(),
  rankGlobal: z.number().optional(),
  village: villagePlaySchema.optional(),
});
export type ScoreResult = z.infer<typeof scoreResultSchema>;

/** GET /api/rankings/:game 질의 */
export const RANKING_SCOPES = ['global', 'friends'] as const;
export type RankingScope = (typeof RANKING_SCOPES)[number];
/** today = KST 오늘 하루 랭킹 */
export const RANKING_PERIODS = ['all', 'today'] as const;
export type RankingPeriod = (typeof RANKING_PERIODS)[number];
export const rankingQuerySchema = z.object({
  scope: z.enum(RANKING_SCOPES).default('global'),
  playerId: playerIdSchema.optional(),
  period: z.enum(RANKING_PERIODS).default('all'),
});
/** `playerId`는 전체 ID가 아니라 앞 4자리 꼬리표다 */
export const rankingEntrySchema = z.object({
  nickname: z.string(),
  playerId: z.string(),
  score: z.number(),
  rank: z.number(),
});
export type RankingEntry = z.infer<typeof rankingEntrySchema>;
export const rankingsSchema = z.object({
  entries: z.array(rankingEntrySchema),
  me: rankingEntrySchema.nullish(),
});
export type Rankings = z.infer<typeof rankingsSchema>;
