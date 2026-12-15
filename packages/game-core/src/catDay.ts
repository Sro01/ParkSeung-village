import type { CatMood, MapDef } from '@psv/shared';
import { createRng } from './rng';

export interface CatDayPlan {
  mood: CatMood;
  homeSpot: string;
  hideSpotIndex: number;
}

// 누적 확률: good 35% / normal 45% / grumpy 20%
const MOOD_TABLE: readonly (readonly [CatMood, number])[] = [
  ['good', 0.35],
  ['normal', 0.8],
  ['grumpy', 1],
];

function moodFor(dayKey: string): CatMood {
  const r = createRng(`mood:${dayKey}`)();
  return MOOD_TABLE.find(([, upTo]) => r < upTo)?.[0] ?? 'normal';
}

export function dailyCatPlan(dayKey: string, map: MapDef): CatDayPlan {
  const spots = Object.keys(map.catSpots);
  if (spots.length === 0) throw new Error(`catSpots가 비어 있음: ${map.id}`);
  // 기분은 날짜만으로 정해 모든 맵이 같고, 자리는 맵마다 따로 뽑는다.
  const rand = createRng(`spot:${map.id}:${dayKey}`);
  const homeSpot = spots[Math.floor(rand() * spots.length)] ?? spots[0] ?? '';
  const hideSpotIndex = Math.floor(rand() * map.hideSpots.length);
  return { mood: moodFor(dayKey), homeSpot, hideSpotIndex };
}
