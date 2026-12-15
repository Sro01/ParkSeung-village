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

type Collected = Pick<
  PlayerProgress,
  'affinityPoints' | 'biteMarks' | 'ownedItems' | 'villageCodes' | 'revealSeen' | 'bestScores'
>;

// 모으기만 하는 값: 친밀도 누적은 큰 값, 자국·옷·마을·반전 시청은 합집합, 기록은 더 좋은 값.
function mergeCollected(a: PlayerProgress, b: PlayerProgress): Collected {
  return {
    affinityPoints: Math.max(a.affinityPoints, b.affinityPoints),
    biteMarks: union(a.biteMarks, b.biteMarks),
    ownedItems: union(a.ownedItems, b.ownedItems),
    villageCodes: union(a.villageCodes, b.villageCodes),
    revealSeen: union(a.revealSeen, b.revealSeen),
    bestScores: mergeBestScores(a.bestScores, b.bestScores),
  };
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
    affinityDay: mergeAffinityDay(local.affinityDay, remote.affinityDay),
    ...mergeCollected(local, remote),
    updatedAt: Math.max(local.updatedAt, remote.updatedAt),
  };
}

/**
 * 같은 플레이어의 서버 백업을 저장할 때(스펙 5.11): 소모성 값(북어·츄르)·외형·닉네임·성별·하루 기록은
 * updatedAt이 새로운 쪽, 모으는 값은 큰 값·합집합. 옛 기기가 늦게 보낸 백업도 모은 것은 잃지 않는다.
 */
export function mergeBackup(stored: PlayerProgress, incoming: PlayerProgress): PlayerProgress {
  const newer = incoming.updatedAt >= stored.updatedAt ? incoming : stored;
  return {
    version: 1,
    playerId: stored.playerId,
    nickname: newer.nickname,
    gender: newer.gender,
    outfit: { ...newer.outfit },
    bugeo: newer.bugeo,
    churu: newer.churu,
    affinityDay: {
      ...newer.affinityDay,
      perInteraction: { ...newer.affinityDay.perInteraction },
    },
    ...mergeCollected(stored, incoming),
    updatedAt: Math.max(stored.updatedAt, incoming.updatedAt),
  };
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x) => b.includes(x));

/**
 * 백업 응답(병합된 서버 진행)에서 이 기기에 없는 모은 값만 받아들인다. 소모성 값·외형은 기기 것을 둔다.
 * 새로 받을 것이 없으면 local을 그대로 돌려준다(받아들임 → 다시 백업이 끝없이 돌지 않게).
 */
export function absorbServerProgress(
  local: PlayerProgress,
  server: PlayerProgress,
): PlayerProgress {
  if (server.playerId !== local.playerId) return local;
  const merged = mergeCollected(local, server);
  const unchanged =
    merged.affinityPoints === local.affinityPoints &&
    sameSet(merged.biteMarks, local.biteMarks) &&
    sameSet(merged.ownedItems, local.ownedItems) &&
    sameSet(merged.villageCodes, local.villageCodes) &&
    sameSet(merged.revealSeen, local.revealSeen) &&
    MINIGAME_IDS.every((g) => merged.bestScores[g] === local.bestScores[g]);
  return unchanged ? local : { ...local, ...merged };
}
