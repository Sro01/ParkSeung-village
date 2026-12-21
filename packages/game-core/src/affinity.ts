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

export interface AffinityProgress {
  level: AffinityLevelDef;
  next: AffinityLevelDef | null;
  /** 다음 단계까지 남은 점수(마지막 단계면 0) */
  toNext: number;
  /** 현재 단계 안에서 0~1(마지막 단계면 1) */
  ratio: number;
}

export function affinityProgress(points: number): AffinityProgress {
  const level = levelForPoints(points);
  const next = AFFINITY_LEVELS.find((def) => def.level === level.level + 1) ?? null;
  if (!next) return { level, next: null, toNext: 0, ratio: 1 };
  return {
    level,
    next,
    toNext: next.minPoints - points,
    ratio: (points - level.minPoints) / (next.minPoints - level.minPoints),
  };
}

/** 단계가 오를 때 한 번 주는 북어 */
export function levelUpBugeo(level: number): number {
  return level;
}

function sourceRule(source: AffinitySource): { amount: number; dailyLimit: number } {
  if (isDailyBonus(source)) return { amount: DAILY_BONUS_AMOUNT[source], dailyLimit: 1 };
  const def = INTERACTIONS[source];
  return { amount: def.affinity, dailyLimit: def.dailyLimit };
}

// 시계를 뒤로 돌려 상한을 다시 채우지 못하게, 저장된 날보다 뒤일 때만 새 날로 본다(빈 dayKey가 가장 이름).
function currentDay(
  p: Pick<PlayerProgress, 'affinityDay'>,
  nowMs: number,
): { day: PlayerProgress['affinityDay']; isNewDay: boolean } {
  const today = dayKey(nowMs);
  const isNewDay = today > p.affinityDay.dayKey;
  return {
    day: isNewDay ? { dayKey: today, gained: 0, perInteraction: {} } : p.affinityDay,
    isNewDay,
  };
}

function gainFor(day: PlayerProgress['affinityDay'], source: AffinitySource): number {
  const { amount, dailyLimit } = sourceRule(source);
  if ((day.perInteraction[source] ?? 0) >= dailyLimit) return 0;
  return Math.max(0, Math.min(amount, DAILY_AFFINITY_CAP - day.gained));
}

/** 오늘 얻은 친밀도 합. 오늘 판정은 applyAffinity·affinityGain과 같다(저장된 날보다 뒤여야 새 날) */
export function todayAffinityGained(p: Pick<PlayerProgress, 'affinityDay'>, nowMs: number): number {
  return currentDay(p, nowMs).day.gained;
}

/** 지금 이 출처로 받으면 실제로 오르는 친밀도(하루 횟수·하루 상한 60을 반영). applyAffinity가 같은 값을 쓴다 */
export function affinityGain(p: PlayerProgress, source: AffinitySource, nowMs: number): number {
  return gainFor(currentDay(p, nowMs).day, source);
}

export function applyAffinity(
  p: PlayerProgress,
  source: AffinitySource,
  nowMs: number,
): {
  progress: PlayerProgress;
  gained: number;
  levelUp: AffinityLevelDef | null;
  /** 이번에 progress에 더한 단계 상승 북어(이미 받은 단계로 다시 오르면 0) */
  bonusBugeo: number;
} {
  const { day, isNewDay } = currentDay(p, nowMs);
  const gained = gainFor(day, source);

  if (gained === 0) {
    const progress = isNewDay ? { ...p, affinityDay: day, updatedAt: nowMs } : p;
    return { progress, gained: 0, levelUp: null, bonusBugeo: 0 };
  }

  const affinityPoints = p.affinityPoints + gained;
  const before = levelForPoints(p.affinityPoints);
  const after = levelForPoints(affinityPoints);
  const levelUp = after.level > before.level ? after : null;
  // 벌점으로 내려갔다 다시 오른 단계는 보너스를 이미 받았으니 다시 주지 않는다
  const bonusBugeo =
    levelUp && levelUp.level > p.affinityBonusLevel ? levelUpBugeo(levelUp.level) : 0;
  return {
    progress: {
      ...p,
      affinityPoints,
      bugeo: p.bugeo + bonusBugeo,
      affinityBonusLevel: bonusBugeo > 0 ? after.level : p.affinityBonusLevel,
      affinityDay: {
        dayKey: day.dayKey,
        gained: day.gained + gained,
        perInteraction: { ...day.perInteraction, [source]: (day.perInteraction[source] ?? 0) + 1 },
      },
      updatedAt: nowMs,
    },
    gained,
    levelUp,
    bonusBugeo,
  };
}

export function applyChaseGiveUpPenalty(p: PlayerProgress, nowMs: number): PlayerProgress {
  return {
    ...p,
    affinityPoints: Math.max(0, p.affinityPoints - CHASE_GIVEUP_PENALTY),
    updatedAt: nowMs,
  };
}
