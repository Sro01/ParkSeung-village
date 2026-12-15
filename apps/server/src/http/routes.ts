import { randomInt } from 'node:crypto';
import { dayKey, isPlausibleScore, mergeProgress, recordPlay } from '@psv/game-core';
import {
  isNicknameAllowed,
  MINIGAME_IDS,
  normalizeCode,
  playerProgressSchema,
  SHARED_VERSION,
  TRANSFER_CODE_LENGTH,
  VILLAGE_CODE_LENGTH,
} from '@psv/shared';
import express, { type ErrorRequestHandler, type Express, type Response } from 'express';
import { z } from 'zod';
import { allowedOrigin } from '../config';
import type { Db } from '../db/database';
import {
  backupPlayerProgress,
  deletePlayer,
  getPlayerProgress,
  issueTransferCode,
  playerIdForTransferCode,
  putPlayerProgress,
} from '../db/players';
import { moveRankings, rankOf, recordScore, topRankings, type RankingEntry } from '../db/rankings';
import {
  createVillage,
  friendIdsOf,
  getVillage,
  isVillageMember,
  moveVillageMemberships,
  saveVillageProgress,
} from '../db/villages';

const BODY_LIMIT = '64kb';
const RANKING_SIZE = 50;
const SCORE_RATE = { max: 3, windowMs: 10_000 };
const VILLAGE_RATE = { max: 3, windowMs: 60_000 };
// 랭킹에 같은 닉네임이 있을 때 구분용. 전체 playerId는 이전 코드 발급 권한과 같아 내려 주지 않는다.
const PLAYER_TAG_LENGTH = 4;

const playerIdSchema = z.string().min(1).max(64);
const codeInputSchema = z.string().max(32);

const backupSchema = z.object({ playerId: playerIdSchema, progress: playerProgressSchema });
const transferSchema = z.object({
  code: codeInputSchema,
  localProgress: playerProgressSchema.optional(),
});
const createVillageSchema = z.object({ playerId: playerIdSchema });
const scoreSchema = z.object({
  playerId: playerIdSchema,
  nickname: z.string().max(64),
  game: z.enum(MINIGAME_IDS),
  score: z.number(),
  durationMs: z.number(),
  villageCode: codeInputSchema.optional(),
});
const rankingQuerySchema = z.object({
  scope: z.enum(['global', 'friends']).default('global'),
  playerId: playerIdSchema.optional(),
  period: z.enum(['all', 'today']).default('all'),
});

// crypto 기반 [0,1) 난수: 코드를 추측해 남의 진행·마을에 들어가는 일을 막는다.
const secureRand = () => randomInt(0, 2 ** 32) / 2 ** 32;

function rateLimiter({ max, windowMs }: { max: number; windowMs: number }) {
  const hits = new Map<string, number[]>();
  let lastSweep = 0;
  return (key: string): boolean => {
    const now = Date.now();
    if (now - lastSweep > windowMs) {
      lastSweep = now;
      for (const [k, times] of hits) if (times.every((t) => now - t >= windowMs)) hits.delete(k);
    }
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= max) return false;
    recent.push(now);
    hits.set(key, recent);
    return true;
  };
}

const badRequest = (res: Response) => res.status(400).json({ error: 'BAD_REQUEST' });
const rateLimited = (res: Response) => res.status(429).json({ error: 'RATE_LIMITED' });

const publicEntry = (e: RankingEntry) => ({
  nickname: e.nickname,
  playerId: e.playerId.slice(0, PLAYER_TAG_LENGTH),
  score: e.score,
  rank: e.rank,
});

/** 마을 발전도가 한 판 늘었다는 알림(열린 방에 장식·반전을 반영하는 쪽이 받는다) */
export interface VillagePlay {
  plays: number;
  revealedNow: boolean;
  decorationIndex: number | null;
}

export function createApp({
  db,
  corsOrigins = [],
  onVillagePlay,
}: {
  db: Db;
  corsOrigins?: readonly string[];
  onVillagePlay?: (code: string, play: VillagePlay) => void;
}): Express {
  const app = express();
  const allowScore = rateLimiter(SCORE_RATE);
  const allowVillage = rateLimiter(VILLAGE_RATE);

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin(req.headers.origin, corsOrigins));
    res.setHeader('Vary', 'Origin');
    if (req.method !== 'OPTIONS') return next();
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
    res.status(204).end();
  });
  app.use(express.json({ limit: BODY_LIMIT }));

  app.get('/health', (_req, res) => {
    res.json({ ok: true, protocol: SHARED_VERSION });
  });

  app.post('/api/players', (req, res) => {
    const body = backupSchema.safeParse(req.body);
    if (
      !body.success ||
      body.data.progress.playerId !== body.data.playerId ||
      !isNicknameAllowed(body.data.progress.nickname)
    ) {
      return badRequest(res);
    }
    backupPlayerProgress(db, body.data.progress);
    res.json({ ok: true });
  });

  app.post('/api/players/:id/transfer-code', (req, res) => {
    const playerId = playerIdSchema.safeParse(req.params.id);
    if (!playerId.success) return badRequest(res);
    if (!getPlayerProgress(db, playerId.data)) {
      return res.status(404).json({ error: 'NO_PLAYER' });
    }
    res.json({ code: issueTransferCode(db, playerId.data, secureRand) });
  });

  app.post('/api/transfer', (req, res) => {
    const body = transferSchema.safeParse(req.body);
    if (!body.success) return badRequest(res);
    const local = body.data.localProgress;
    if (local && !isNicknameAllowed(local.nickname)) return badRequest(res);

    const code = normalizeCode(body.data.code, TRANSFER_CODE_LENGTH);
    const remoteId = code === null ? null : playerIdForTransferCode(db, code);
    const remote = remoteId === null ? null : getPlayerProgress(db, remoteId);
    if (!remote) return res.status(404).json({ error: 'INVALID_CODE' });
    if (!local) return res.json({ progress: remote });

    // 덮어쓰지 않고 합친다. 이후 이 기기는 서버의 playerId로 통일되고 옛 ID의 기록도 따라온다.
    const merged = mergeProgress(local, remote);
    db.transaction(() => {
      putPlayerProgress(db, merged);
      if (local.playerId !== merged.playerId) {
        moveRankings(db, local.playerId, merged.playerId);
        moveVillageMemberships(db, local.playerId, merged.playerId);
        deletePlayer(db, local.playerId);
      }
    })();
    res.json({ progress: merged });
  });

  app.post('/api/villages', (req, res) => {
    const body = createVillageSchema.safeParse(req.body);
    if (!body.success) return badRequest(res);
    if (!allowVillage(body.data.playerId)) return rateLimited(res);
    res.json({ code: createVillage(db, body.data.playerId, Date.now(), secureRand) });
  });

  // 없는 코드로 마을을 만들지 않는다. 코드가 형식에 안 맞아도 같은 "없는 마을"이다.
  app.get('/api/villages/:code', (req, res) => {
    const code = normalizeCode(req.params.code, VILLAGE_CODE_LENGTH);
    const village = code === null ? null : getVillage(db, code);
    if (!village) return res.status(404).json({ error: 'NO_VILLAGE' });
    res.json({ code: village.code, plays: village.plays, revealedAt: village.revealedAt });
  });

  // 읽고 더하고 쓰기를 한 트랜잭션으로 묶어, 같은 마을에 동시에 온 판도 하나씩 쌓이고 반전은 한 번만 난다.
  const recordVillagePlay = db.transaction((code: string, nowMs: number): VillagePlay | null => {
    const village = getVillage(db, code);
    if (!village) return null;
    const result = recordPlay(village, nowMs);
    saveVillageProgress(db, code, result.next);
    return {
      plays: result.next.plays,
      revealedNow: result.revealedNow,
      decorationIndex: result.decorationIndex,
    };
  });

  // 마을 발전도를 바꾸는 곳은 이 함수 하나다. 그 마을의 구성원이 한 판만 쌓는다.
  function applyVillagePlay(rawCode: string, playerId: string, nowMs: number) {
    const code = normalizeCode(rawCode, VILLAGE_CODE_LENGTH);
    if (code === null || !isVillageMember(db, code, playerId)) return null;
    const play = recordVillagePlay(code, nowMs);
    if (play === null) return null;
    try {
      onVillagePlay?.(code, play);
    } catch (err) {
      // 점수·발전도는 이미 저장됐다. 방 반영 실패로 응답을 망치지 않는다.
      console.error('마을 발전도 알림 실패', err);
    }
    return play;
  }

  app.post('/api/scores', (req, res) => {
    const body = scoreSchema.safeParse(req.body);
    if (!body.success) return badRequest(res);
    const { playerId, game, score, durationMs, villageCode } = body.data;
    const nickname = body.data.nickname.trim();
    if (!isNicknameAllowed(nickname)) return badRequest(res);
    if (!allowScore(playerId)) return rateLimited(res);
    if (!isPlausibleScore(game, score, durationMs)) return res.json({ accepted: false });

    const nowMs = Date.now();
    recordScore(db, { playerId, nickname, game, score, dayKey: dayKey(nowMs), nowMs });
    const village =
      villageCode === undefined ? null : applyVillagePlay(villageCode, playerId, nowMs);
    res.json({
      accepted: true,
      rankGlobal: rankOf(db, { game }, playerId)?.rank,
      ...(village && { village }),
    });
  });

  app.get('/api/rankings/:game', (req, res) => {
    const game = z.enum(MINIGAME_IDS).safeParse(req.params.game);
    const query = rankingQuerySchema.safeParse(req.query);
    if (!game.success || !query.success) return badRequest(res);
    const { scope, playerId, period } = query.data;
    if (scope === 'friends' && playerId === undefined) return badRequest(res);

    const range = {
      game: game.data,
      dayKey: period === 'today' ? dayKey(Date.now()) : undefined,
      playerIds:
        scope === 'friends' && playerId !== undefined ? friendIdsOf(db, playerId) : undefined,
    };
    const me = playerId === undefined ? null : rankOf(db, range, playerId);
    res.json({
      entries: topRankings(db, { ...range, limit: RANKING_SIZE }).map(publicEntry),
      ...(me && { me: publicEntry(me) }),
    });
  });

  app.use((_req, res) => {
    res.status(404).json({ error: 'NOT_FOUND' });
  });

  // 본문 파싱 실패(잘못된 JSON, 64KB 초과)를 포함한 4xx는 모두 BAD_REQUEST로 답한다.
  const onError: ErrorRequestHandler = (err: unknown, _req, res, _next) => {
    const status =
      typeof err === 'object' && err !== null && 'status' in err && typeof err.status === 'number'
        ? err.status
        : 500;
    if (status >= 400 && status < 500) return badRequest(res);
    console.error(err);
    res.status(500).json({ error: 'SERVER' });
  };
  app.use(onError);

  return app;
}
