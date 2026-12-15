import type { MinigameId } from './ids';

export interface MinigameDef {
  name: string;
  scoreUnit: string;
  higherIsBetter: boolean;
}

export const MINIGAMES: Readonly<Record<MinigameId, MinigameDef>> = {
  flee366: { name: '366일 도망', scoreUnit: '일', higherIsBetter: true },
  patChallenge: { name: '궁디팡팡 챌린지', scoreUnit: '회', higherIsBetter: true },
  findSeungjil: { name: '씅질이 찾기', scoreUnit: '초', higherIsBetter: false },
};
