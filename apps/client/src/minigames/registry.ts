import type { MinigameId } from '@psv/shared';
import type { Minigame } from './types';

export type MinigameLoader = () => Promise<Minigame>;

/** 미니게임마다 한 줄. 동적 import라 게임마다 청크가 따로 나온다 */
export const MINIGAME_REGISTRY = {
  patChallenge: () => import('./patChallenge').then((m) => m.createPatChallenge()),
  flee366: () => import('./flee366').then((m) => m.createFlee366()),
} satisfies Partial<Record<MinigameId, MinigameLoader>>;

const loaders: Partial<Record<MinigameId, MinigameLoader>> = MINIGAME_REGISTRY;

export function isMinigameRegistered(id: MinigameId): boolean {
  return loaders[id] !== undefined;
}

export function loadMinigame(id: MinigameId): Promise<Minigame> {
  const loader = loaders[id];
  if (!loader) return Promise.reject(new Error(`등록되지 않은 미니게임: ${id}`));
  return loader();
}
