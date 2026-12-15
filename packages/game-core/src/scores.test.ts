import { describe, expect, test } from 'vitest';
import { MAPS, PAT_MAX_TAPS_PER_SEC, isWalkable } from '@psv/shared';
import { dailyCatPlan } from './catDay';
import {
  MAX_SCORE_DURATION_MS,
  findHideSpot,
  flee366Days,
  isPlausibleScore,
  patChallengeScore,
} from './scores';

describe('flee366Days', () => {
  test('초당 6일, 내림', () => {
    expect(flee366Days(0)).toBe(0);
    expect(flee366Days(999)).toBe(5);
    expect(flee366Days(61_000)).toBe(366);
    expect(flee366Days(61_200)).toBe(367);
  });
});

describe('patChallengeScore', () => {
  test('patChallengeScore는 10초 창 밖 탭 제외', () => {
    expect(patChallengeScore([0, 9_999, 10_000], 0)).toBe(2);
  });

  test('시작 전 탭 제외, 같은 시각 탭은 각각 셈', () => {
    expect(patChallengeScore([499, 500, 500, 10_499, 10_500], 500)).toBe(3);
    expect(patChallengeScore([], 0)).toBe(0);
  });
});

describe('findHideSpot', () => {
  test('같은 날 같은 위치, dailyCatPlan의 hideSpotIndex를 따름', () => {
    const map = MAPS.parkseung;
    const day = '2026-12-16';
    expect(findHideSpot(day, map)).toEqual(findHideSpot(day, map));
    expect(findHideSpot(day, map)).toEqual(map.hideSpots[dailyCatPlan(day, map).hideSpotIndex]);
  });

  test('여러 날의 숨는 곳이 모두 통행 가능 칸이고 날마다 바뀜', () => {
    const spots = Array.from({ length: 60 }, (_, i) =>
      findHideSpot(new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), MAPS.parkseung),
    );
    for (const s of spots) expect(isWalkable(MAPS.parkseung, s)).toBe(true);
    expect(new Set(spots.map((s) => `${s.x},${s.z}`)).size).toBeGreaterThan(1);
  });

  test('숨는 곳이 없는 맵은 throw', () => {
    expect(() => findHideSpot('2026-12-16', { ...MAPS.parkseung, hideSpots: [] })).toThrow();
  });
});

describe('isPlausibleScore', () => {
  test('초당 20회 초과 팡팡 점수 거부', () => {
    expect(isPlausibleScore('patChallenge', 201, 10_000)).toBe(false);
    expect(isPlausibleScore('patChallenge', 200, 10_000)).toBe(true);
    expect(PAT_MAX_TAPS_PER_SEC * 10).toBe(200);
  });

  test('팡팡: 0점 허용, 소수 거부', () => {
    expect(isPlausibleScore('patChallenge', 0, 10_000)).toBe(true);
    expect(isPlausibleScore('patChallenge', 10.5, 10_000)).toBe(false);
  });

  test('366일 도망: 경과 시간의 날수 + 6까지', () => {
    expect(isPlausibleScore('flee366', 372, 61_000)).toBe(true);
    expect(isPlausibleScore('flee366', 373, 61_000)).toBe(false);
    expect(isPlausibleScore('flee366', 6, 0)).toBe(true);
    expect(isPlausibleScore('flee366', 7, 0)).toBe(false);
    expect(isPlausibleScore('flee366', 0, 500)).toBe(true);
    expect(isPlausibleScore('flee366', 100.5, 61_000)).toBe(false);
  });

  test('씅질이 찾기: 2초 이상, 경과 시간 + 1초 이하, 소수 둘째 자리까지', () => {
    expect(isPlausibleScore('findSeungjil', 2, 2_000)).toBe(true);
    expect(isPlausibleScore('findSeungjil', 1.99, 2_000)).toBe(false);
    expect(isPlausibleScore('findSeungjil', 31, 30_000)).toBe(true);
    expect(isPlausibleScore('findSeungjil', 31.01, 30_000)).toBe(false);
    expect(isPlausibleScore('findSeungjil', 12.34, 12_340)).toBe(true);
    expect(isPlausibleScore('findSeungjil', 12.3, 12_340)).toBe(true);
    expect(isPlausibleScore('findSeungjil', 12.345, 12_345)).toBe(false);
  });

  test.each(['patChallenge', 'flee366', 'findSeungjil'] as const)(
    '%s: 음수·NaN·Infinity 점수와 이상한 경과 시간 거부',
    (game) => {
      for (const score of [-1, Number.NaN, Infinity, -Infinity]) {
        expect(isPlausibleScore(game, score, 30_000)).toBe(false);
      }
      for (const durationMs of [-1, Number.NaN, Infinity, MAX_SCORE_DURATION_MS + 1]) {
        expect(isPlausibleScore(game, 5, durationMs)).toBe(false);
      }
      expect(isPlausibleScore(game, 5, MAX_SCORE_DURATION_MS)).toBe(true);
    },
  );
});
