import { FLEE_DAYS_PER_SEC, MINIGAMES, PAT_CHALLENGE_MS } from '@psv/shared';
import type { MinigameId } from '@psv/shared';

// 미니게임은 1~2분이다. 그보다 훨씬 긴 판은 조작으로 본다.
export const MAX_SCORE_DURATION_MS = 3_600_000;

export function flee366Days(elapsedMs: number): number {
  return Math.floor((elapsedMs / 1000) * FLEE_DAYS_PER_SEC);
}

export function patChallengeScore(tapTimesMs: readonly number[], startMs: number): number {
  const endMs = startMs + PAT_CHALLENGE_MS;
  return tapTimesMs.filter((t) => t >= startMs && t < endMs).length;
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
      // 여러 손가락 연타를 각각 세므로 횟수 상한은 두지 않는다(사용자 결정)
      return Number.isInteger(score);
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

/** 한 판의 씅코인: 닿은 칸 중 가장 높은 칸의 개수. 첫 칸에 못 닿으면 0 */
export function coinReward(game: MinigameId, score: number): number {
  const { higherIsBetter, coinTiers } = MINIGAMES[game];
  const reached = coinTiers.filter((t) => (higherIsBetter ? score >= t.score : score <= t.score));
  return reached.at(-1)?.coin ?? 0;
}
