import { MINIGAMES, type MinigameId, type PlayerProgress, type RoomKind } from '@psv/shared';

export function isBetterScore(game: MinigameId, score: number, best: number | undefined): boolean {
  if (best === undefined) return true;
  return MINIGAMES[game].higherIsBetter ? score > best : score < best;
}

export function applyPlayReward(
  p: PlayerProgress,
  game: MinigameId,
  score: number,
  coin: number,
): PlayerProgress {
  const better = isBetterScore(game, score, p.bestScores[game]);
  return {
    ...p,
    coin: p.coin + coin,
    bestScores: better ? { ...p.bestScores, [game]: score } : p.bestScores,
  };
}

/** 발전도를 쌓을 마을(스펙 5.7): 친구 마을 안이면 그 마을, 아니면 가장 최근에 들어간 친구 마을, 없으면 생략 */
export function pickVillageCode(
  room: { kind: RoomKind; villageCode: string | null } | null,
  villageCodes: readonly string[],
): string | undefined {
  if (room?.kind === 'friend' && room.villageCode) return room.villageCode;
  return villageCodes.at(-1);
}
