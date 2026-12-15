import { VILLAGE_REVEAL_PLAYS } from '@psv/shared';

export interface VillageProgress {
  plays: number;
  revealedAt: number | null;
}

export interface RecordPlayResult {
  next: VillageProgress;
  decorationIndex: number | null;
  revealedNow: boolean;
}

export function recordPlay(v: Readonly<VillageProgress>, nowMs: number): RecordPlayResult {
  const plays = v.plays + 1;
  const decorationIndex = plays >= 1 && plays <= VILLAGE_REVEAL_PLAYS ? plays - 1 : null;
  const revealedNow = plays === VILLAGE_REVEAL_PLAYS && v.revealedAt === null;
  return {
    next: { plays, revealedAt: revealedNow ? nowMs : v.revealedAt },
    decorationIndex,
    revealedNow,
  };
}
