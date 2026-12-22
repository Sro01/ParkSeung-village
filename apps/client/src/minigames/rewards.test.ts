import { createProgress } from '@psv/shared';
import { describe, expect, it } from 'vitest';
import { applyPlayReward, bugeoReward, isBetterScore, pickVillageCode } from './rewards';

describe('bugeoReward', () => {
  it('궁디팡팡은 많이 칠수록 북어가 1→2→3개', () => {
    expect(bugeoReward('patChallenge', 0)).toBe(1);
    expect(bugeoReward('patChallenge', 59)).toBe(1);
    expect(bugeoReward('patChallenge', 60)).toBe(2);
    expect(bugeoReward('patChallenge', 99)).toBe(2);
    expect(bugeoReward('patChallenge', 100)).toBe(3);
  });

  it('366일 도망은 버틴 날수 구간', () => {
    expect(bugeoReward('flee366', 119)).toBe(1);
    expect(bugeoReward('flee366', 120)).toBe(2);
    expect(bugeoReward('flee366', 365)).toBe(2);
    expect(bugeoReward('flee366', 366)).toBe(3);
  });

  it('씅질이 찾기는 낮을수록 좋아서 빨리 찾을수록 많이 받는다', () => {
    expect(bugeoReward('findSeungjil', 150)).toBe(1);
    expect(bugeoReward('findSeungjil', 90)).toBe(2);
    expect(bugeoReward('findSeungjil', 45)).toBe(3);
    expect(bugeoReward('findSeungjil', 12.34)).toBe(3);
  });
});

describe('isBetterScore', () => {
  it('기록이 없으면 무엇이든 신기록', () => {
    expect(isBetterScore('patChallenge', 0, undefined)).toBe(true);
    expect(isBetterScore('findSeungjil', 170, undefined)).toBe(true);
  });

  it('높을수록 좋은 게임은 더 클 때만, 같으면 신기록 아님', () => {
    expect(isBetterScore('patChallenge', 81, 80)).toBe(true);
    expect(isBetterScore('patChallenge', 80, 80)).toBe(false);
    expect(isBetterScore('patChallenge', 79, 80)).toBe(false);
  });

  it('낮을수록 좋은 게임은 더 작을 때만', () => {
    expect(isBetterScore('findSeungjil', 30.5, 31)).toBe(true);
    expect(isBetterScore('findSeungjil', 31, 31)).toBe(false);
    expect(isBetterScore('findSeungjil', 40, 31)).toBe(false);
  });
});

describe('applyPlayReward', () => {
  const base = createProgress('p1', '집사', 'female', 0);

  it('북어를 더하고 더 좋은 기록이면 bestScores를 바꾼다', () => {
    const p = applyPlayReward({ ...base, bestScores: { patChallenge: 50 } }, 'patChallenge', 70, 2);
    expect(p.bugeo).toBe(base.bugeo + 2);
    expect(p.bestScores.patChallenge).toBe(70);
  });

  it('더 나쁜 기록은 최고 기록을 건드리지 않는다(낮을수록 좋은 게임 포함)', () => {
    const p = applyPlayReward({ ...base, bestScores: { findSeungjil: 20 } }, 'findSeungjil', 35, 1);
    expect(p.bestScores.findSeungjil).toBe(20);
    expect(p.bugeo).toBe(base.bugeo + 1);
  });

  it('입력을 바꾸지 않는다', () => {
    const before = JSON.stringify(base);
    applyPlayReward(base, 'flee366', 200, 2);
    expect(JSON.stringify(base)).toBe(before);
  });
});

describe('pickVillageCode', () => {
  it('친구 마을 안이면 그 마을 코드', () => {
    expect(pickVillageCode({ kind: 'friend', villageCode: 'ABC234' }, ['ZZZ999'])).toBe('ABC234');
  });

  it('공개 채널이거나 방 밖이면 가장 최근에 들어간(배열 마지막) 친구 마을', () => {
    expect(pickVillageCode({ kind: 'public', villageCode: null }, ['OLD222', 'NEW333'])).toBe(
      'NEW333',
    );
    expect(pickVillageCode(null, ['ONLY44'])).toBe('ONLY44');
  });

  it('들어간 친구 마을이 없으면 생략', () => {
    expect(pickVillageCode(null, [])).toBeUndefined();
    expect(pickVillageCode({ kind: 'public', villageCode: null }, [])).toBeUndefined();
  });
});
