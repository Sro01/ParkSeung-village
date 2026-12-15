import type { BodyPart, CatMood } from '@psv/shared';

/** 노출 부위가 하나일 때 만지면 물릴 확률 */
export const BITE_BASE_CHANCE: Readonly<Record<CatMood, number>> = {
  good: 0.1,
  normal: 0.25,
  grumpy: 0.5,
};
/** 노출 부위가 하나 늘 때마다 더하는 확률 */
export const BITE_EXTRA_PART_CHANCE = 0.05;

export function biteChance(mood: CatMood, exposed: readonly BodyPart[]): number {
  const parts = new Set(exposed).size;
  if (parts === 0) return 0;
  return Math.min(1, BITE_BASE_CHANCE[mood] + (parts - 1) * BITE_EXTRA_PART_CHANCE);
}

export function pickBitePart(exposed: readonly BodyPart[], rand: () => number): BodyPart | null {
  if (exposed.length === 0) return null;
  return exposed[Math.floor(rand() * exposed.length)] ?? exposed[exposed.length - 1] ?? null;
}
