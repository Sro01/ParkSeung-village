import { MINIGAME_IDS, MINIGAMES } from '@psv/shared';
import type { PlayerProgress } from '@psv/shared';

type PerInteraction = PlayerProgress['affinityDay']['perInteraction'];
type BestScores = PlayerProgress['bestScores'];

function union<T>(a: readonly T[], b: readonly T[]): T[] {
  return [...new Set([...a, ...b])];
}

function mergeBestScores(a: BestScores, b: BestScores): BestScores {
  const out: BestScores = {};
  for (const game of MINIGAME_IDS) {
    const x = a[game];
    const y = b[game];
    if (x === undefined && y === undefined) continue;
    if (x === undefined || y === undefined) {
      out[game] = x ?? y;
      continue;
    }
    out[game] = MINIGAMES[game].higherIsBetter ? Math.max(x, y) : Math.min(x, y);
  }
  return out;
}

function mergeAffinityDay(
  a: PlayerProgress['affinityDay'],
  b: PlayerProgress['affinityDay'],
): PlayerProgress['affinityDay'] {
  if (a.dayKey !== b.dayKey) {
    // YYYY-MM-DD는 문자열 비교가 곧 날짜 비교이고, 빈 dayKey는 가장 오래된 것으로 친다.
    const newer = a.dayKey > b.dayKey ? a : b;
    return { ...newer, perInteraction: { ...newer.perInteraction } };
  }
  const perInteraction: PerInteraction = { ...a.perInteraction };
  for (const [key, count] of Object.entries(b.perInteraction) as [keyof PerInteraction, number][]) {
    perInteraction[key] = Math.max(perInteraction[key] ?? 0, count);
  }
  // 같은 날은 합하지 않고 큰 값만 취해 기기를 오가며 하루 상한을 넘지 못하게 한다.
  return { dayKey: a.dayKey, gained: Math.max(a.gained, b.gained), perInteraction };
}

// 이전 코드로 다른 기기 진행을 가져올 때 덮어쓰지 않고 합친다. 이후 플레이어 ID는 remote로 통일한다.
export function mergeProgress(local: PlayerProgress, remote: PlayerProgress): PlayerProgress {
  const newer = local.updatedAt > remote.updatedAt ? local : remote;
  return {
    version: 1,
    playerId: remote.playerId,
    nickname: newer.nickname,
    gender: newer.gender,
    outfit: { ...newer.outfit },
    bugeo: Math.max(local.bugeo, remote.bugeo),
    churu: Math.max(local.churu, remote.churu),
    affinityPoints: Math.max(local.affinityPoints, remote.affinityPoints),
    affinityDay: mergeAffinityDay(local.affinityDay, remote.affinityDay),
    biteMarks: union(local.biteMarks, remote.biteMarks),
    ownedItems: union(local.ownedItems, remote.ownedItems),
    villageCodes: union(local.villageCodes, remote.villageCodes),
    revealSeen: union(local.revealSeen, remote.revealSeen),
    bestScores: mergeBestScores(local.bestScores, remote.bestScores),
    updatedAt: Math.max(local.updatedAt, remote.updatedAt),
  };
}
