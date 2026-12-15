import {
  BODY_PARTS,
  GENDERS,
  INTERACTION_IDS,
  MINIGAME_IDS,
  type PlayerProgress,
} from '@psv/shared';
import { z } from 'zod';

export const PROGRESS_KEY = 'psv.progress.v1';

const count = z.number().int().nonnegative();

export const playerProgressSchema: z.ZodType<PlayerProgress> = z.object({
  version: z.literal(1),
  playerId: z.string().min(1).max(64),
  nickname: z.string(),
  gender: z.enum(GENDERS),
  outfit: z.object({ top: z.string(), bottom: z.string(), hat: z.string().nullable() }),
  bugeo: count,
  churu: count,
  affinityPoints: count,
  affinityDay: z.object({
    dayKey: z.string(),
    gained: count,
    perInteraction: z.partialRecord(
      z.enum([...INTERACTION_IDS, 'dailyGreeting', 'findSuccess']),
      count,
    ),
  }),
  biteMarks: z.array(z.enum(BODY_PARTS)),
  ownedItems: z.array(z.string()),
  villageCodes: z.array(z.string()),
  revealSeen: z.array(z.string()),
  bestScores: z.partialRecord(z.enum(MINIGAME_IDS), z.number()),
  updatedAt: z.number(),
});

export function loadProgress(): PlayerProgress | null {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (raw === null) return null;
    const parsed = playerProgressSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function saveProgress(p: PlayerProgress): void {
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(p));
  } catch {
    // 저장소가 막힌 브라우저(사생활 보호 모드 등)에서는 서버 백업만 남는다
  }
}
