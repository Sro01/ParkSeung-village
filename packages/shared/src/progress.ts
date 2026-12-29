import { z } from 'zod';
import { AFFINITY_SOURCES } from './affinity';
import { BODY_PARTS, GENDERS, MINIGAME_IDS } from './ids';
import type { Gender } from './ids';
import { homeLayoutSchema } from './furniture';
import { DEFAULT_HOME_STYLE, homeStyleSchema } from './homeStyle';
import { DEFAULT_OUTFIT } from './wardrobe';
import type { Outfit } from './wardrobe';

const count = z.number().int().nonnegative();

// 기기 저장·서버 백업·이전 코드 병합이 모두 이 모양으로 검증한다. 타입도 여기서 나온다.
const storedProgressSchema = z.object({
  version: z.literal(1),
  playerId: z.string().min(1).max(64),
  nickname: z.string(),
  gender: z.enum(GENDERS),
  outfit: z.object({
    top: z.string(),
    bottom: z.string(),
    hat: z.string().nullable(),
  }) satisfies z.ZodType<Outfit>,
  /** 씅코인. 북어가 돈이던 때의 저장에는 없다 */
  coin: count.optional(),
  bugeo: count,
  churu: count,
  affinityPoints: count,
  // 단계 상승 씅코인 보너스를 이미 받은 가장 높은 단계. 벌점으로 내려갔다 다시 올라도 같은 단계 보너스는 한 번만
  affinityBonusLevel: count.default(0),
  // 석상에서 마지막으로 씅코인을 받은 서울 날짜(dayKey). 빈 값 = 받은 적 없음
  statueDay: z.string().max(10).default(''),
  affinityDay: z.object({
    dayKey: z.string(),
    gained: count,
    perInteraction: z.partialRecord(z.enum(AFFINITY_SOURCES), count),
  }),
  biteMarks: z.array(z.enum(BODY_PARTS)),
  ownedItems: z.array(z.string()),
  villageCodes: z.array(z.string()),
  revealSeen: z.array(z.string()),
  bestScores: z.partialRecord(z.enum(MINIGAME_IDS), z.number()),
  /** 마이룸 가구 배치(가진 가구는 ownedItems) */
  homeLayout: homeLayoutSchema.default([]),
  /** 마이룸 벽지·바닥·액자(산 것은 ownedItems) */
  homeStyle: homeStyleSchema.default(DEFAULT_HOME_STYLE),
  /** 배치나 벽지·바닥·액자를 마지막으로 바꾼 시각. 다른 값만 바꾼 기기의 옛 집이 새 집을 덮지 않게 따로 센다. 0 = 이 값이 없던 때의 저장 */
  homeUpdatedAt: z.number().default(0),
  /** 분신 씅질이에서 마지막으로 코인을 받은 판(matchId). 그 결과가 다시 와도 두 번 주지 않는다 */
  cloneMatchPaid: z.string().max(64).optional(),
  updatedAt: z.number(),
});

// 처음 만난 씅질이에게 바로 북어를 드려 볼 수 있게 몇 개 쥐여 준다.
export const STARTING_BUGEO = 3;
export const STARTING_COIN = 3;

// 북어가 돈이던 때의 저장: 가진 북어를 그대로 씅코인으로 바꾸고, 간식 북어는 처음 몫을 준다
export const playerProgressSchema = storedProgressSchema.transform(({ coin, ...p }) =>
  coin === undefined ? { ...p, coin: p.bugeo, bugeo: STARTING_BUGEO } : { ...p, coin },
);

export type PlayerProgress = z.infer<typeof playerProgressSchema>;

export function createProgress(
  playerId: string,
  nickname: string,
  gender: Gender,
  nowMs: number,
): PlayerProgress {
  return {
    version: 1,
    playerId,
    nickname,
    gender,
    outfit: { ...DEFAULT_OUTFIT },
    coin: STARTING_COIN,
    bugeo: STARTING_BUGEO,
    churu: 0,
    affinityPoints: 0,
    affinityBonusLevel: 0,
    statueDay: '',
    affinityDay: { dayKey: '', gained: 0, perInteraction: {} },
    biteMarks: [],
    ownedItems: [DEFAULT_OUTFIT.top, DEFAULT_OUTFIT.bottom],
    villageCodes: [],
    revealSeen: [],
    bestScores: {},
    homeLayout: [],
    homeStyle: { ...DEFAULT_HOME_STYLE },
    homeUpdatedAt: 0,
    updatedAt: nowMs,
  };
}
