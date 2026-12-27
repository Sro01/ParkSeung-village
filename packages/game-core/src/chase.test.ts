import { describe, expect, test } from 'vitest';
import {
  APPEASE_PAT_TAPS,
  APPEASE_PAT_WINDOW_MS,
  CHASE_GIVEUP_MS,
  ICE_RUN_SPEED,
  ICE_SPEED_FACTOR,
  PLAYER_RUN_SPEED,
  PLAYER_WALK_SPEED,
} from '@psv/shared';
import { chaseOutcome, walkSpeed } from './chase';
import type { ChaseState } from './chase';

const state: ChaseState = { targetId: 'a', startedAt: 1_000 };

describe('chaseOutcome', () => {
  test('추격: 60초 지나면 gaveUp', () => {
    expect(chaseOutcome({ targetId: 'a', startedAt: 0 }, 60_000, { type: 'tick' })).toBe('gaveUp');
  });

  test('추격: 59,999ms는 continue, 60,000ms는 gaveUp', () => {
    expect(chaseOutcome(state, 1_000 + CHASE_GIVEUP_MS - 1, { type: 'tick' })).toBe('continue');
    expect(chaseOutcome(state, 1_000 + CHASE_GIVEUP_MS, { type: 'tick' })).toBe('gaveUp');
  });

  test('추격: 3초 안에 10번 팡팡하면 해제, 9번이면 계속', () => {
    const now = 5_000;
    expect(
      chaseOutcome(state, now, {
        type: 'selfAppease',
        taps: APPEASE_PAT_TAPS,
        windowMs: APPEASE_PAT_WINDOW_MS,
      }),
    ).toBe('released');
    expect(chaseOutcome(state, now, { type: 'selfAppease', taps: 9, windowMs: 3_000 })).toBe(
      'continue',
    );
    expect(chaseOutcome(state, now, { type: 'selfAppease', taps: 10, windowMs: 3_001 })).toBe(
      'continue',
    );
  });

  test('추격: 다른 주민이 북어 주면 해제', () => {
    expect(chaseOutcome(state, 5_000, { type: 'otherGaveBugeo' })).toBe('released');
  });

  test('60초가 지난 뒤 들어온 해제는 released로 침', () => {
    const late = 1_000 + CHASE_GIVEUP_MS + 500;
    expect(chaseOutcome(state, late, { type: 'otherGaveBugeo' })).toBe('released');
    expect(chaseOutcome(state, late, { type: 'selfAppease', taps: 12, windowMs: 2_000 })).toBe(
      'released',
    );
  });

  test('60초 뒤 실패한 팡팡은 gaveUp', () => {
    const late = 1_000 + CHASE_GIVEUP_MS + 500;
    expect(chaseOutcome(state, late, { type: 'selfAppease', taps: 3, windowMs: 2_000 })).toBe(
      'gaveUp',
    );
  });
});

test('쫓기거나 눈을 굴리면 느려지고, 둘이 겹치면 배율이 곱해진다', () => {
  expect(walkSpeed(false, false)).toBe(PLAYER_WALK_SPEED);
  const [chased, rolling] = [walkSpeed(true, false), walkSpeed(false, true)];
  expect(chased).toBeLessThan(PLAYER_WALK_SPEED);
  expect(rolling).toBeLessThan(PLAYER_WALK_SPEED);
  expect(walkSpeed(true, true)).toBeCloseTo((chased * rolling) / PLAYER_WALK_SPEED);
  expect(walkSpeed(true, false, true) / chased).toBeCloseTo(ICE_SPEED_FACTOR);
});

test('달리면 빨라지지만 쫓기거나 눈덩이를 굴릴 때는 걷는 속도 그대로다', () => {
  expect(walkSpeed(false, false, false, true)).toBe(PLAYER_RUN_SPEED);
  expect(PLAYER_RUN_SPEED / PLAYER_WALK_SPEED).toBeCloseTo(1.25);
  // 빙판에서 달려도 배율이 겹치지 않는다
  expect(walkSpeed(false, false, true, true)).toBe(ICE_RUN_SPEED);
  expect(ICE_RUN_SPEED).toBeLessThan(PLAYER_RUN_SPEED * ICE_SPEED_FACTOR);
  for (const ice of [false, true])
    for (const [chased, rolling] of [
      [true, false],
      [false, true],
      [true, true],
    ] as const)
      expect(walkSpeed(chased, rolling, ice, true)).toBe(walkSpeed(chased, rolling, ice));
});
