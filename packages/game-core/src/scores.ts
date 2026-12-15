import { FLEE_DAYS_PER_SEC, PAT_CHALLENGE_MS, PAT_MAX_TAPS_PER_SEC } from '@psv/shared';
import type { MapDef, MinigameId, Vec2 } from '@psv/shared';
import { dailyCatPlan } from './catDay';

// 미니게임은 1~2분이다. 그보다 훨씬 긴 판은 조작으로 본다.
export const MAX_SCORE_DURATION_MS = 3_600_000;

export function flee366Days(elapsedMs: number): number {
  return Math.floor((elapsedMs / 1000) * FLEE_DAYS_PER_SEC);
}

export function patChallengeScore(tapTimesMs: readonly number[], startMs: number): number {
  const endMs = startMs + PAT_CHALLENGE_MS;
  return tapTimesMs.filter((t) => t >= startMs && t < endMs).length;
}

export function findHideSpot(dayKey: string, map: MapDef): Vec2 {
  const spot = map.hideSpots[dailyCatPlan(dayKey, map).hideSpotIndex];
  if (!spot) throw new Error(`hideSpots가 비어 있음: ${map.id}`);
  return { x: spot.x, z: spot.z };
}

// 서버가 받은 경과 시간과 클라 점수 사이의 전송·프레임 지연을 1초까지 봐준다.
const SCORE_CLOCK_SLACK_MS = 1000;
// 숨는 곳까지 걷고 행동 버튼을 누르는 데 최소 2초는 걸린다.
const FIND_MIN_SEC = 2;

// 랭킹 동점을 줄이려고 씅질이 찾기 기록은 소수 둘째 자리(0.01초)까지 받는다.
function hasAtMostTwoDecimals(n: number): boolean {
  return Math.abs(Math.round(n * 100) - n * 100) < 1e-6;
}

export function isPlausibleScore(game: MinigameId, score: number, durationMs: number): boolean {
  if (!Number.isFinite(score) || score < 0) return false;
  if (!Number.isFinite(durationMs) || durationMs < 0 || durationMs > MAX_SCORE_DURATION_MS) {
    return false;
  }
  switch (game) {
    case 'patChallenge':
      return Number.isInteger(score) && score <= PAT_MAX_TAPS_PER_SEC * (PAT_CHALLENGE_MS / 1000);
    case 'flee366':
      return Number.isInteger(score) && score <= flee366Days(durationMs + SCORE_CLOCK_SLACK_MS);
    case 'findSeungjil':
      return (
        hasAtMostTwoDecimals(score) &&
        score >= FIND_MIN_SEC &&
        score * 1000 <= durationMs + SCORE_CLOCK_SLACK_MS
      );
  }
}
