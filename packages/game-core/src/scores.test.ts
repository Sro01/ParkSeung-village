import { describe, expect, test } from 'vitest';
import {
  MAX_SCORE_DURATION_MS,
  coinReward,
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

describe('isPlausibleScore', () => {
  test('팡팡은 여러 손가락 연타를 세므로 횟수 상한이 없다', () => {
    expect(isPlausibleScore('patChallenge', 206, 10_000)).toBe(true);
    expect(isPlausibleScore('patChallenge', 1000, 10_000)).toBe(true);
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

describe('coinReward', () => {
  test.each([
    ['patChallenge', 0, 0],
    ['patChallenge', 149, 0],
    ['patChallenge', 150, 1],
    ['patChallenge', 151, 1],
    ['patChallenge', 249, 1],
    ['patChallenge', 250, 2],
    ['patChallenge', 251, 2],
    ['patChallenge', 399, 2],
    ['patChallenge', 400, 3],
    ['patChallenge', 401, 3],
    ['flee366', 0, 0],
    ['flee366', 199, 0],
    ['flee366', 200, 2],
    ['flee366', 201, 2],
    ['flee366', 499, 2],
    ['flee366', 500, 4],
    ['flee366', 501, 4],
    ['flee366', 899, 4],
    ['flee366', 900, 6],
    ['flee366', 901, 6],
    // 180초 = 3분을 다 쓰고 못 찾은 판
    ['findSeungjil', 180, 0],
    ['findSeungjil', 90.01, 0],
    ['findSeungjil', 90, 1],
    ['findSeungjil', 89.99, 1],
    ['findSeungjil', 45.01, 1],
    ['findSeungjil', 45, 2],
    ['findSeungjil', 44.99, 2],
    ['findSeungjil', 20.01, 2],
    ['findSeungjil', 20, 3],
    ['findSeungjil', 19.99, 3],
  ] as const)('%s %d → %d개', (game, score, coin) => {
    expect(coinReward(game, score)).toBe(coin);
  });
});
