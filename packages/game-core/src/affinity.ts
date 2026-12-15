import {
  AFFINITY_LEVELS,
  CHASE_GIVEUP_PENALTY,
  DAILY_AFFINITY_CAP,
  DAILY_GREETING_AFFINITY,
  FIND_SUCCESS_AFFINITY,
  INTERACTIONS,
} from '@psv/shared';
import type { AffinityLevelDef, InteractionId, PlayerProgress } from '@psv/shared';
import { dayKey } from './time';

export type AffinitySource = InteractionId | 'dailyGreeting' | 'findSuccess';

export function levelForPoints(points: number): AffinityLevelDef {
  let found: AffinityLevelDef | undefined;
  for (const def of AFFINITY_LEVELS) {
    if (points >= def.minPoints) found = def;
  }
  return found ?? (AFFINITY_LEVELS[0] as AffinityLevelDef);
}

function sourceRule(source: AffinitySource): { amount: number; dailyLimit: number } {
  if (source === 'dailyGreeting') return { amount: DAILY_GREETING_AFFINITY, dailyLimit: 1 };
  if (source === 'findSuccess') return { amount: FIND_SUCCESS_AFFINITY, dailyLimit: 1 };
  const def = INTERACTIONS[source];
  return { amount: def.affinity, dailyLimit: def.dailyLimit };
}

export function applyAffinity(
  p: PlayerProgress,
  source: AffinitySource,
  nowMs: number,
): { progress: PlayerProgress; gained: number; levelUp: AffinityLevelDef | null } {
  const today = dayKey(nowMs);
  const isNewDay = p.affinityDay.dayKey !== today;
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
        dayKey: today,
        gained: day.gained + gained,
        perInteraction: { ...day.perInteraction, [source]: count + 1 },
      },
      updatedAt: nowMs,
    },
    gained,
    levelUp: after.level > before.level ? after : null,
  };
}

export function applyChaseGiveUpPenalty(p: PlayerProgress): PlayerProgress {
  return { ...p, affinityPoints: Math.max(0, p.affinityPoints - CHASE_GIVEUP_PENALTY) };
}
