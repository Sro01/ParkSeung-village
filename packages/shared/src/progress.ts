import type { BodyPart, Gender, InteractionId, MinigameId } from './ids';
import { DEFAULT_OUTFIT } from './wardrobe';

export interface PlayerProgress {
  version: 1;
  playerId: string;
  nickname: string;
  gender: Gender;
  outfit: { top: string; bottom: string; hat: string | null };
  bugeo: number;
  churu: number;
  affinityPoints: number;
  affinityDay: {
    dayKey: string;
    gained: number;
    perInteraction: Partial<Record<InteractionId | 'dailyGreeting' | 'findSuccess', number>>;
  };
  biteMarks: BodyPart[];
  ownedItems: string[];
  villageCodes: string[];
  revealSeen: string[];
  bestScores: Partial<Record<MinigameId, number>>;
  updatedAt: number;
}

// 처음 만난 씅질이에게 바로 북어를 드려 볼 수 있게 몇 개 쥐여 준다.
export const STARTING_BUGEO = 3;

export function createProgress(
  playerId: string,
  nickname: string,
  gender: Gender,
  nowMs: number,
): PlayerProgress {
  return {
    version: 1,
    playerId,
    nickname,
    gender,
    outfit: { ...DEFAULT_OUTFIT },
    bugeo: STARTING_BUGEO,
    churu: 0,
    affinityPoints: 0,
    affinityDay: { dayKey: '', gained: 0, perInteraction: {} },
    biteMarks: [],
    ownedItems: [DEFAULT_OUTFIT.top, DEFAULT_OUTFIT.bottom],
    villageCodes: [],
    revealSeen: [],
    bestScores: {},
    updatedAt: nowMs,
  };
}
