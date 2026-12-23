import { randomInt } from 'node:crypto';
import { dayKey, isPlausibleScore, mergeBackup, mergeProgress, recordPlay } from '@psv/game-core';
import {
  backupRequestSchema,
  createVillageRequestSchema,
  homesQuerySchema,
  isNicknameAllowed,
  MINIGAME_IDS,
  normalizeCode,
  playerIdSchema,
  rankingQuerySchema,
  scoreRequestSchema,
  SHARED_VERSION,
  TRANSFER_CODE_LENGTH,
  transferRequestSchema,
  VILLAGE_CODE_LENGTH,
  type Home,
  type HttpError,
  type PlayerProgress,
  type VillagePlay,
} from '@psv/shared';
import express, {
  type ErrorRequestHandler,
  type Express,
  type Request,
  type Response,
} from 'express';
import { z } from 'zod';
import { allowedOrigin } from '../config';
import type { Db } from '../db/database';
import {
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
  villageMemberIds,
} from '../db/villages';
import { homeIdOf } from '../homeId';
import { clientAddress, CODE_GUESS_RULES, KeyedLimiter, type RateRule } from '../rateLimit';

const BODY_LIMIT = '64kb';
const RANKING_SIZE = 50;
const HOMES_MAX = 50;
// 랭킹에 같은 닉네임이 있을 때 구분용. 전체 playerId는 이전 코드 발급 권한과 같아 내려 주지 않는다.
const PLAYER_TAG_LENGTH = 4;
// 기기 시계가 조금 빠른 것은 봐주되, 먼 미래 시각이 저장돼 이후 백업이 모두 "옛것"이 되는 일은 막는다.
const FUTURE_SLACK_MS = 60_000;

const SCORE_RULES: readonly RateRule[] = [{ burst: 3, perSec: 3 / 10 }];
const VILLAGE_PLAYER_RULES: readonly RateRule[] = [{ burst: 3, perSec: 3 / 60 }];
// playerId를 바꿔 가며 만드는 것을 막는 주소 기준 상한(1분 5개, 하루 50개)
const VILLAGE_ADDRESS_RULES: readonly RateRule[] = [
  { burst: 5, perSec: 5 / 60 },
  { burst: 50, perSec: 50 / 86_400 },
];

// crypto 기반 [0,1) 난수: 코드를 추측해 남의 진행·마을에 들어가는 일을 막는다.
const secureRand = () => randomInt(0, 2 ** 32) / 2 ** 32;

const fail = (res: Response, status: number, error: HttpError) =>
  res.status(status).json({ error });
const badRequest = (res: Response) => fail(res, 400, 'BAD_REQUEST');
const rateLimited = (res: Response) => fail(res, 429, 'RATE_LIMITED');

// 배포 도중 아직 열려 있는 옛 클라이언트(coin을 모르고 북어를 돈으로 씀) 전용. 배포가 끝나면 지운다
const forOldClient = (rawSent: object, progress: PlayerProgress): PlayerProgress =>
  'coin' in rawSent ? progress : { ...progress, bugeo: progress.coin };

// 위와 같은 옛 클라이언트 전용: 모르는 값(간식 북어·가구 배치)은 기본값으로 덮지 않고 서버 것을 지킨다
const fromOldClient = (
  rawSent: object,
  sent: PlayerProgress,
  stored: PlayerProgress,
): PlayerProgress =>
  'coin' in rawSent
    ? sent
    : {
        ...sent,
        bugeo: stored.bugeo,
        homeLayout: stored.homeLayout,
        homeStyle: stored.homeStyle,
      };

const publicEntry = (e: RankingEntry) => ({
  nickname: e.nickname,
  playerId: e.playerId.slice(0, PLAYER_TAG_LENGTH),
  score: e.score,
  rank: e.rank,
});

export function createApp({
  db,
  corsOrigins = [],
  onVillagePlay,
  homeVisitors = () => 0,
  codeGuesses = new KeyedLimiter(CODE_GUESS_RULES),
  trustProxy = false,
}: {
  db: Db;
  corsOrigins?: readonly string[];
  /** 마을 발전도가 한 판 늘면(열린 방에 장식·반전을 반영하는 쪽이 받는다) */
  onVillagePlay?: (code: string, play: VillagePlay) => void;
  /** 지금 그 집(homeId)에 있는 사람 수 */
  homeVisitors?: (homeId: string) => number;
  /** 없는 코드 대입 실패 횟수. 방 입장(defineVillageRoom)과 같은 것을 넘겨 함께 센다 */
  codeGuesses?: KeyedLimiter;
  trustProxy?: boolean;
}): Express {
  const app = express();
  const scoreLimit = new KeyedLimiter(SCORE_RULES);
  const villagePlayerLimit = new KeyedLimiter(VILLAGE_PLAYER_RULES);
  const villageAddressLimit = new KeyedLimiter(VILLAGE_ADDRESS_RULES);
  const addressOf = (req: Request) =>
    clientAddress((name) => req.get(name), req.socket.remoteAddress, trustProxy) ?? 'unknown';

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

  // 저장된 진행이 있으면 덮어쓰지 않고 mergeBackup으로 합친 결과를 저장하고 돌려준다.
  app.post('/api/players', (req, res) => {
    const body = backupRequestSchema.safeParse(req.body);
    if (
      !body.success ||
      body.data.progress.playerId !== body.data.playerId ||
      !isNicknameAllowed(body.data.progress.nickname)
    ) {
      return badRequest(res);
    }
    const now = Date.now();
    const sent = body.data.progress;
    const incoming: PlayerProgress =
      sent.updatedAt > now + FUTURE_SLACK_MS ? { ...sent, updatedAt: now } : sent;
    const stored = getPlayerProgress(db, incoming.playerId);
    const progress = stored
      ? mergeBackup(stored, fromOldClient(req.body.progress, incoming, stored))
      : incoming;
    putPlayerProgress(db, progress);
    res.json({ ok: true, progress: forOldClient(req.body.progress, progress) });
  });

  app.post('/api/players/:id/transfer-code', (req, res) => {
    const playerId = playerIdSchema.safeParse(req.params.id);
    if (!playerId.success) return badRequest(res);
    if (!getPlayerProgress(db, playerId.data)) return fail(res, 404, 'NO_PLAYER');
    res.json({ code: issueTransferCode(db, playerId.data, secureRand) });
  });

  app.post('/api/transfer', (req, res) => {
    const body = transferRequestSchema.safeParse(req.body);
    if (!body.success) return badRequest(res);
    const local = body.data.localProgress;
    if (local && !isNicknameAllowed(local.nickname)) return badRequest(res);

    const address = addressOf(req);
    if (codeGuesses.blocked(address, Date.now())) return rateLimited(res);
    const code = normalizeCode(body.data.code, TRANSFER_CODE_LENGTH);
    const remoteId = code === null ? null : playerIdForTransferCode(db, code);
    const remote = remoteId === null ? null : getPlayerProgress(db, remoteId);
    if (!remote) {
      codeGuesses.take(address, Date.now());
      return fail(res, 404, 'INVALID_CODE');
    }
    if (!local) return res.json({ progress: remote });

    // 덮어쓰지 않고 합친다. 이후 이 기기는 서버의 playerId로 통일되고 옛 ID의 기록도 따라온다.
    // 같은 플레이어면 백업과 같다: 큰 값을 고르면 방금 쓴 돈이 돌아온다
    const mine = fromOldClient(req.body.localProgress, local, remote);
    const merged =
      local.playerId === remote.playerId ? mergeBackup(remote, mine) : mergeProgress(mine, remote);
    db.transaction(() => {
      putPlayerProgress(db, merged);
      if (local.playerId !== merged.playerId) {
        moveRankings(db, local.playerId, merged.playerId);
        moveVillageMemberships(db, local.playerId, merged.playerId);
        deletePlayer(db, local.playerId);
      }
    })();
    res.json({ progress: forOldClient(req.body.localProgress, merged) });
  });

  app.post('/api/villages', (req, res) => {
    const body = createVillageRequestSchema.safeParse(req.body);
    if (!body.success) return badRequest(res);
    const now = Date.now();
    if (!villagePlayerLimit.take(body.data.playerId, now)) return rateLimited(res);
    if (!villageAddressLimit.take(addressOf(req), now)) return rateLimited(res);
    res.json({ code: createVillage(db, body.data.playerId, now, secureRand) });
  });

  // 없는 코드로 마을을 만들지 않는다. 코드가 형식에 안 맞아도 같은 "없는 마을"이다.
  // 실패가 쌓인 주소는 맞는 코드도 막는다(맞았는지 알려 주면 대입을 계속할 수 있으므로).
  app.get('/api/villages/:code', (req, res) => {
    const address = addressOf(req);
    if (codeGuesses.blocked(address, Date.now())) return rateLimited(res);
    const code = normalizeCode(req.params.code, VILLAGE_CODE_LENGTH);
    const village = code === null ? null : getVillage(db, code);
    if (!village) {
      codeGuesses.take(address, Date.now());
      return fail(res, 404, 'NO_VILLAGE');
    }
    res.json({ code: village.code, plays: village.plays, revealedAt: village.revealedAt });
  });

  app.get('/api/villages/:code/homes', (req, res) => {
    const query = homesQuerySchema.safeParse(req.query);
    if (!query.success) return badRequest(res);
    const me = query.data.playerId;
    const address = addressOf(req);
    if (codeGuesses.blocked(address, Date.now())) return rateLimited(res);
    const code = normalizeCode(req.params.code, VILLAGE_CODE_LENGTH);
    const village = code === null ? null : getVillage(db, code);
    // 주민이 아닌 것도 없는 마을과 똑같이 세야, 막히는 속도로 있는 코드인지 알아낼 수 없다
    if (!village || !isVillageMember(db, village.code, me)) {
      codeGuesses.take(address, Date.now());
      return fail(res, 404, 'NO_VILLAGE');
    }
    if (village.revealedAt === null) return fail(res, 404, 'NO_VILLAGE');

    const homes: Home[] = [];
    for (const playerId of [me, ...villageMemberIds(db, village.code).filter((id) => id !== me)]) {
      if (homes.length === HOMES_MAX) break;
      const mine = playerId === me;
      const nickname = getPlayerProgress(db, playerId)?.nickname;
      if (nickname === undefined && !mine) continue;
      const homeId = homeIdOf(playerId);
      homes.push({ homeId, nickname: nickname ?? '', mine, visitors: homeVisitors(homeId) });
    }
    res.json({ homes });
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
    const body = scoreRequestSchema.safeParse(req.body);
    if (!body.success) return badRequest(res);
    const { playerId, game, score, durationMs, villageCode } = body.data;
    const nickname = body.data.nickname.trim();
    if (!isNicknameAllowed(nickname)) return badRequest(res);
    if (!scoreLimit.take(playerId, Date.now())) return rateLimited(res);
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
    fail(res, 404, 'NOT_FOUND');
  });

  // 본문 파싱 실패(잘못된 JSON, 64KB 초과)를 포함한 4xx는 모두 BAD_REQUEST로 답한다.
  const onError: ErrorRequestHandler = (err: unknown, _req, res, _next) => {
    const status =
      typeof err === 'object' && err !== null && 'status' in err && typeof err.status === 'number'
        ? err.status
        : 500;
    if (status >= 400 && status < 500) return badRequest(res);
    console.error(err);
    fail(res, 500, 'SERVER');
  };
  app.use(onError);

  return app;
}
