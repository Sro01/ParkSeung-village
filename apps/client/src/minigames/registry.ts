import type { MinigameId } from '@psv/shared';
import type { Minigame } from './types';

export type MinigameLoader = () => Promise<Minigame>;

/** 미니게임마다 한 줄. 동적 import라 게임마다 청크가 따로 나온다. 새 MinigameId를 더하면 여기도 채워야 타입이 통과한다 */
export const MINIGAME_REGISTRY = {
  patChallenge: () => import('./patChallenge').then((m) => m.createPatChallenge()),
  flee366: () => import('./flee366').then((m) => m.createFlee366()),
  findSeungjil: () => import('./findSeungjil').then((m) => m.createFindSeungjil()),
} satisfies Record<MinigameId, MinigameLoader>;

export function loadMinigame(id: MinigameId): Promise<Minigame> {
  return MINIGAME_REGISTRY[id]();
}
