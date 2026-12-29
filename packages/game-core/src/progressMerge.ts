import { DEFAULT_HOME_STYLE, HOME_STYLE_SLOTS, MINIGAME_IDS, MINIGAMES } from '@psv/shared';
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
  | 'affinityPoints'
  | 'affinityBonusLevel'
  | 'statueDay'
  | 'biteMarks'
  | 'ownedItems'
  | 'villageCodes'
  | 'revealSeen'
  | 'bestScores'
  | 'cloneMatchPaid'
>;

// 모으기만 하는 값: 친밀도 누적·보너스 받은 단계는 큰 값, 석상에서 받은 날은 늦은 날, 자국·옷·마을·반전 시청은 합집합, 기록은 더 좋은 값.
// 코인을 받은 판은 나중 저장의 것. 이 칸을 모르는 옛 클라이언트의 저장이 지우지 않는다.
function mergeCollected(a: PlayerProgress, b: PlayerProgress): Collected {
  const [newer, older] = a.updatedAt >= b.updatedAt ? [a, b] : [b, a];
  const cloneMatchPaid = newer.cloneMatchPaid ?? older.cloneMatchPaid;
  return {
    ...(cloneMatchPaid !== undefined && { cloneMatchPaid }),
    affinityPoints: Math.max(a.affinityPoints, b.affinityPoints),
    affinityBonusLevel: Math.max(a.affinityBonusLevel, b.affinityBonusLevel),
    statueDay: a.statueDay > b.statueDay ? a.statueDay : b.statueDay,
    biteMarks: union(a.biteMarks, b.biteMarks),
    ownedItems: union(a.ownedItems, b.ownedItems),
    villageCodes: union(a.villageCodes, b.villageCodes),
    revealSeen: union(a.revealSeen, b.revealSeen),
    bestScores: mergeBestScores(a.bestScores, b.bestScores),
  };
}

const isDecorated = ({ homeLayout, homeStyle }: PlayerProgress) =>
  homeLayout.length > 0 ||
  HOME_STYLE_SLOTS.some((slot) => homeStyle[slot] !== DEFAULT_HOME_STYLE[slot]);

type Home = Pick<PlayerProgress, 'homeLayout' | 'homeStyle' | 'homeUpdatedAt'>;

/** 집은 더 나중에 꾸민 쪽. 시각이 같으면(시각이 없던 저장끼리) 꾸며 둔 쪽, 그래도 같으면 마지막 저장 */
function mergeHome(a: PlayerProgress, b: PlayerProgress): Home {
  const last = a.updatedAt > b.updatedAt ? a : b;
  let from = last;
  if (a.homeUpdatedAt !== b.homeUpdatedAt) from = a.homeUpdatedAt > b.homeUpdatedAt ? a : b;
  else if (isDecorated(a) !== isDecorated(b)) from = isDecorated(a) ? a : b;
  return {
    homeLayout: [...from.homeLayout],
    homeStyle: { ...from.homeStyle },
    homeUpdatedAt: from.homeUpdatedAt,
  };
}

// 이전 코드로 다른 기기 진행을 가져올 때 덮어쓰지 않고 합친다. 이후 플레이어 ID는 remote로 통일한다.
export function mergeProgress(local: PlayerProgress, remote: PlayerProgress): PlayerProgress {
  const newer = local.updatedAt > remote.updatedAt ? local : remote;
  // 새 기기의 진행은 늘 더 최신이라 updatedAt으로 고르면 꾸며 둔 집이 빈 방으로 덮인다
  const home = isDecorated(remote) ? remote : local;
  return {
    version: 1,
    playerId: remote.playerId,
    nickname: newer.nickname,
    gender: newer.gender,
    outfit: { ...newer.outfit },
    coin: Math.max(local.coin, remote.coin),
    bugeo: Math.max(local.bugeo, remote.bugeo),
    churu: Math.max(local.churu, remote.churu),
    affinityDay: mergeAffinityDay(local.affinityDay, remote.affinityDay),
    homeLayout: [...home.homeLayout],
    homeStyle: { ...home.homeStyle },
    homeUpdatedAt: Math.max(local.homeUpdatedAt, remote.homeUpdatedAt),
    ...mergeCollected(local, remote),
    updatedAt: Math.max(local.updatedAt, remote.updatedAt),
  };
}

type LastWrite = Pick<
  PlayerProgress,
  'nickname' | 'gender' | 'outfit' | 'coin' | 'bugeo' | 'churu' | 'affinityDay'
>;

// 마지막 저장 우선 값: 기기를 오가면 가장 나중에 저장한 쪽의 것을 그대로 쓴다(스펙 5.11).
function lastWrite(p: PlayerProgress): LastWrite {
  return {
    nickname: p.nickname,
    gender: p.gender,
    outfit: { ...p.outfit },
    coin: p.coin,
    bugeo: p.bugeo,
    churu: p.churu,
    affinityDay: { ...p.affinityDay, perInteraction: { ...p.affinityDay.perInteraction } },
  };
}

/**
 * 같은 플레이어의 서버 백업을 저장할 때(스펙 5.11): 소모성 값(씅코인·북어·츄르)·외형·닉네임·성별·하루 기록은
 * updatedAt이 새로운 쪽, 집은 더 나중에 꾸민 쪽, 모으는 값은 큰 값·합집합. 옛 기기가 늦게 보낸 백업도 모은 것은 잃지 않는다.
 */
export function mergeBackup(stored: PlayerProgress, incoming: PlayerProgress): PlayerProgress {
  const newer = incoming.updatedAt >= stored.updatedAt ? incoming : stored;
  return {
    version: 1,
    playerId: stored.playerId,
    ...lastWrite(newer),
    ...mergeCollected(stored, incoming),
    ...mergeHome(stored, incoming),
    updatedAt: Math.max(stored.updatedAt, incoming.updatedAt),
  };
}

const sameLayout = (a: PlayerProgress['homeLayout'], b: PlayerProgress['homeLayout']) =>
  a.length === b.length &&
  a.every((i, n) => {
    const o = b[n];
    return o?.id === i.id && o.x === i.x && o.z === i.z && o.rot === i.rot;
  });

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x) => b.includes(x));

function sameCounts(a: PerInteraction, b: PerInteraction): boolean {
  const keys = Object.keys(a) as (keyof PerInteraction)[];
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

function sameLastWrite(a: PlayerProgress, b: PlayerProgress): boolean {
  return (
    a.nickname === b.nickname &&
    a.gender === b.gender &&
    a.outfit.top === b.outfit.top &&
    a.outfit.bottom === b.outfit.bottom &&
    a.outfit.hat === b.outfit.hat &&
    a.coin === b.coin &&
    a.bugeo === b.bugeo &&
    a.churu === b.churu &&
    a.affinityDay.dayKey === b.affinityDay.dayKey &&
    a.affinityDay.gained === b.affinityDay.gained &&
    sameCounts(a.affinityDay.perInteraction, b.affinityDay.perInteraction)
  );
}

function sameHome(a: Home, b: Home): boolean {
  return (
    a.homeUpdatedAt === b.homeUpdatedAt &&
    sameLayout(a.homeLayout, b.homeLayout) &&
    HOME_STYLE_SLOTS.every((slot) => a.homeStyle[slot] === b.homeStyle[slot])
  );
}

function sameCollected(merged: Collected, p: PlayerProgress): boolean {
  return (
    merged.affinityPoints === p.affinityPoints &&
    merged.affinityBonusLevel === p.affinityBonusLevel &&
    merged.statueDay === p.statueDay &&
    merged.cloneMatchPaid === p.cloneMatchPaid &&
    sameSet(merged.biteMarks, p.biteMarks) &&
    sameSet(merged.ownedItems, p.ownedItems) &&
    sameSet(merged.villageCodes, p.villageCodes) &&
    sameSet(merged.revealSeen, p.revealSeen) &&
    MINIGAME_IDS.every((g) => merged.bestScores[g] === p.bestScores[g])
  );
}

/**
 * 백업 응답(서버에 저장된 병합 결과)을 이 기기 진행에 반영한다. 모은 값은 큰 값·합집합, 집은 더 나중에 꾸민 쪽으로 받고,
 * 마지막 저장 우선 값은 서버 쪽 updatedAt이 이 기기의 마지막 변경보다 새로울 때(다른 기기가 더 나중에 저장)만 받는다.
 * 이 기기가 더 최신이면(백업을 보낸 뒤 또 바꿨거나 오프라인으로 쌓인 변경) 기기 것을 둔다 — 그 값은 밀린 백업으로 올라간다.
 * 받을 것이 없으면 local을 그대로 돌려준다(흡수 → 다시 백업이 되풀이되지 않게).
 */
export function absorbServerProgress(
  local: PlayerProgress,
  server: PlayerProgress,
): PlayerProgress {
  if (server.playerId !== local.playerId) return local;
  const collected = mergeCollected(local, server);
  const merged = mergeHome(local, server);
  // 같으면 배열을 새로 만들지 않아 방에 배치를 다시 보내지 않는다
  const home = sameHome(merged, local) ? null : merged;
  const adopt = server.updatedAt > local.updatedAt && !sameLastWrite(local, server);
  if (!adopt && !home && sameCollected(collected, local)) return local;
  return {
    ...local,
    ...(adopt && { ...lastWrite(server), updatedAt: server.updatedAt }),
    ...collected,
    ...home,
  };
}
