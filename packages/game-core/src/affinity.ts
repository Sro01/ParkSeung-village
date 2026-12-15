import {
  AFFINITY_LEVELS,
  CHASE_GIVEUP_PENALTY,
  DAILY_AFFINITY_CAP,
  DAILY_GREETING_AFFINITY,
  FIND_SUCCESS_AFFINITY,
  DAILY_BONUS_SOURCES,
  INTERACTIONS,
} from '@psv/shared';
import type {
  AffinityLevelDef,
  AffinitySource,
  DailyBonusSource,
  PlayerProgress,
} from '@psv/shared';
import { dayKey } from './time';

// 예전부터 game-core에서 가져다 쓰던 이름이라 그대로 내보낸다.
export type { AffinitySource } from '@psv/shared';

const DAILY_BONUS_AMOUNT: Readonly<Record<DailyBonusSource, number>> = {
  dailyGreeting: DAILY_GREETING_AFFINITY,
  findSuccess: FIND_SUCCESS_AFFINITY,
};

function isDailyBonus(source: AffinitySource): source is DailyBonusSource {
  return (DAILY_BONUS_SOURCES as readonly string[]).includes(source);
}

export function levelForPoints(points: number): AffinityLevelDef {
  let found: AffinityLevelDef | undefined;
  for (const def of AFFINITY_LEVELS) {
    if (points >= def.minPoints) found = def;
  }
  return found ?? (AFFINITY_LEVELS[0] as AffinityLevelDef);
}

function sourceRule(source: AffinitySource): { amount: number; dailyLimit: number } {
  if (isDailyBonus(source)) return { amount: DAILY_BONUS_AMOUNT[source], dailyLimit: 1 };
  const def = INTERACTIONS[source];
  return { amount: def.affinity, dailyLimit: def.dailyLimit };
}

export function applyAffinity(
  p: PlayerProgress,
  source: AffinitySource,
  nowMs: number,
): { progress: PlayerProgress; gained: number; levelUp: AffinityLevelDef | null } {
  const today = dayKey(nowMs);
  // 시계를 뒤로 돌려 상한을 다시 채우지 못하게, 저장된 날보다 뒤일 때만 새 날로 본다(빈 dayKey가 가장 이름).
  const isNewDay = today > p.affinityDay.dayKey;
  const day = isNewDay ? { dayKey: today, gained: 0, perInteraction: {} } : p.affinityDay;

  const { amount, dailyLimit } = sourceRule(source);
  const count = day.perInteraction[source] ?? 0;
  const gained =
    count >= dailyLimit ? 0 : Math.max(0, Math.min(amount, DAILY_AFFINITY_CAP - day.gained));

  if (gained === 0) {
    const progress = isNewDay ? { ...p, affinityDay: day, updatedAt: nowMs } : p;
    return { progress, gained: 0, levelUp: null };
  }

  const affinityPoints = p.affinityPoints + gained;
  const before = levelForPoints(p.affinityPoints);
  const after = levelForPoints(affinityPoints);
  return {
    progress: {
      ...p,
      affinityPoints,
      affinityDay: {
        dayKey: day.dayKey,
        gained: day.gained + gained,
        perInteraction: { ...day.perInteraction, [source]: count + 1 },
      },
      updatedAt: nowMs,
    },
    gained,
    levelUp: after.level > before.level ? after : null,
  };
}

export function applyChaseGiveUpPenalty(p: PlayerProgress, nowMs: number): PlayerProgress {
  return {
    ...p,
    affinityPoints: Math.max(0, p.affinityPoints - CHASE_GIVEUP_PENALTY),
    updatedAt: nowMs,
  };
}
