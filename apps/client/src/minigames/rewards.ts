import { MINIGAMES, type MinigameId, type PlayerProgress, type RoomKind } from '@psv/shared';

/** 북어 2개·3개를 받는 점수 경계. 낮을수록 좋은 게임은 이 값 이하일 때 받는다 */
export const BUGEO_BANDS: Readonly<Record<MinigameId, { two: number; three: number }>> = {
  patChallenge: { two: 60, three: 100 },
  // 30초(180일)·61초(366일)
  flee366: { two: 180, three: 366 },
  findSeungjil: { two: 90, three: 45 },
};

/** 끝까지 마친 판은 적어도 1개, 점수 구간에 따라 최대 3개 */
export function bugeoReward(game: MinigameId, score: number): 1 | 2 | 3 {
  const { two, three } = BUGEO_BANDS[game];
  const reached = (edge: number) =>
    MINIGAMES[game].higherIsBetter ? score >= edge : score <= edge;
  if (reached(three)) return 3;
  if (reached(two)) return 2;
  return 1;
}

export function isBetterScore(game: MinigameId, score: number, best: number | undefined): boolean {
  if (best === undefined) return true;
  return MINIGAMES[game].higherIsBetter ? score > best : score < best;
}

export function applyPlayReward(
  p: PlayerProgress,
  game: MinigameId,
  score: number,
  bugeo: number,
): PlayerProgress {
  const better = isBetterScore(game, score, p.bestScores[game]);
  return {
    ...p,
    bugeo: p.bugeo + bugeo,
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
