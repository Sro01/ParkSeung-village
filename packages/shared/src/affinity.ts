import { INTERACTION_IDS } from './ids';

export interface AffinityLevelDef {
  level: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  name: string;
  minPoints: number;
}

export const AFFINITY_LEVELS: readonly AffinityLevelDef[] = [
  { level: 1, name: '낯선 주민', minPoints: 0 },
  { level: 2, name: '츄르 셔틀', minPoints: 40 },
  { level: 3, name: '북어 셔틀', minPoints: 120 },
  { level: 4, name: '캔따개', minPoints: 240 },
  { level: 5, name: '등 긁개', minPoints: 400 },
  { level: 6, name: '정수리 긁개', minPoints: 600 },
  { level: 7, name: '집사', minPoints: 850 },
];

// 상호작용 말고 하루 한 번만 주는 보너스 출처.
export const DAILY_BONUS_SOURCES = ['dailyGreeting', 'findSuccess'] as const;
export type DailyBonusSource = (typeof DAILY_BONUS_SOURCES)[number];

export const AFFINITY_SOURCES = [...INTERACTION_IDS, ...DAILY_BONUS_SOURCES] as const;
export type AffinitySource = (typeof AFFINITY_SOURCES)[number];
