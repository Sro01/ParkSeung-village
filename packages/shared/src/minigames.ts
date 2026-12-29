import { CLONE_GAME_ID } from './ids';
import type { MinigameId, RankedGameId } from './ids';

/** 씅코인 지급 기준 한 칸: 점수가 score에 닿으면(같아도) coin개 */
export interface CoinTier {
  score: number;
  coin: number;
}

export interface MinigameDef {
  name: string;
  scoreUnit: string;
  higherIsBetter: boolean;
  /** 쉬운 칸부터. 가장 높이 닿은 칸 하나만 받고, 첫 칸에 못 닿으면 0개 */
  coinTiers: readonly [CoinTier, CoinTier, CoinTier];
}

export const MINIGAMES: Readonly<Record<MinigameId, MinigameDef>> = {
  flee366: {
    name: '366일 도망',
    scoreUnit: '일',
    higherIsBetter: true,
    coinTiers: [
      { score: 200, coin: 2 },
      { score: 500, coin: 4 },
      { score: 900, coin: 6 },
    ],
  },
  patChallenge: {
    name: '궁디팡팡 챌린지',
    scoreUnit: '회',
    higherIsBetter: true,
    coinTiers: [
      { score: 150, coin: 1 },
      { score: 250, coin: 2 },
      { score: 400, coin: 3 },
    ],
  },
  findSeungjil: {
    name: '씅질이 찾기',
    scoreUnit: '초',
    higherIsBetter: false,
    coinTiers: [
      { score: 90, coin: 1 },
      { score: 45, coin: 2 },
      { score: 20, coin: 3 },
    ],
  },
};

/** 랭킹 화면에 보일 이름·단위 */
export const RANKED_GAMES: Readonly<
  Record<RankedGameId, Pick<MinigameDef, 'name' | 'scoreUnit' | 'higherIsBetter'>>
> = {
  ...MINIGAMES,
  [CLONE_GAME_ID]: { name: '분신 씅질이', scoreUnit: '승', higherIsBetter: true },
};
