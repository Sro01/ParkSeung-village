import { describe, expect, test } from 'vitest';
import { createProgress } from '@psv/shared';
import type { PlayerProgress } from '@psv/shared';
import { mergeProgress } from './progressMerge';

const base = (over: Partial<PlayerProgress> = {}): PlayerProgress => ({
  ...createProgress('p', '주민', 'male', 0),
  ...over,
});

const local = base({
  playerId: 'local-id',
  nickname: '로컬',
  gender: 'female',
  outfit: { top: 'top_short_white', bottom: 'bottom_skirt_pink', hat: 'hat_straw' },
  bugeo: 12,
  churu: 1,
  affinityPoints: 40,
  affinityDay: { dayKey: '2026-12-16', gained: 20, perInteraction: { pat: 3, giveBugeo: 1 } },
  biteMarks: ['leftArm', 'neck'],
  ownedItems: ['top_basic', 'bottom_basic', 'top_short_white'],
  villageCodes: ['AAAAAA'],
  revealSeen: [],
  bestScores: { patChallenge: 150, findSeungjil: 40 },
  updatedAt: 2_000,
});

const remote = base({
  playerId: 'remote-id',
  nickname: '원격',
  gender: 'male',
  bugeo: 5,
  churu: 4,
  affinityPoints: 90,
  affinityDay: { dayKey: '2026-12-16', gained: 35, perInteraction: { pat: 1, walk: 1 } },
  biteMarks: ['neck', 'rightLeg'],
  ownedItems: ['top_basic', 'bottom_basic', 'hat_cap_red'],
  villageCodes: ['BBBBBB', 'AAAAAA'],
  revealSeen: ['BBBBBB'],
  bestScores: { patChallenge: 120, findSeungjil: 25.5, flee366: 400 },
  updatedAt: 1_000,
});

const clone = (p: PlayerProgress): PlayerProgress =>
  JSON.parse(JSON.stringify(p)) as PlayerProgress;

const sorted = (xs: readonly string[]): string[] => [...xs].sort();

describe('mergeProgress', () => {
  test('진행 병합: 큰 값·합집합·더 좋은 기록', () => {
    const m = mergeProgress(local, remote);
    expect(m.playerId).toBe('remote-id');
    expect(m.version).toBe(1);
    expect([m.bugeo, m.churu, m.affinityPoints]).toEqual([12, 4, 90]);
    expect(m.biteMarks).toEqual(['leftArm', 'neck', 'rightLeg']);
    expect(m.ownedItems).toEqual(['top_basic', 'bottom_basic', 'top_short_white', 'hat_cap_red']);
    expect(m.villageCodes).toEqual(['AAAAAA', 'BBBBBB']);
    expect(m.revealSeen).toEqual(['BBBBBB']);
    // findSeungjil은 낮을수록 좋다. flee366은 한쪽에만 있다.
    expect(m.bestScores).toEqual({ patChallenge: 150, findSeungjil: 25.5, flee366: 400 });
    expect(m.updatedAt).toBe(2_000);
  });

  test('외형·닉네임·성별은 updatedAt이 최신인 쪽', () => {
    const m = mergeProgress(local, remote);
    expect([m.nickname, m.gender]).toEqual(['로컬', 'female']);
    expect(m.outfit).toEqual(local.outfit);
    const n = mergeProgress({ ...local, updatedAt: 500 }, remote);
    expect([n.nickname, n.gender]).toEqual(['원격', 'male']);
    expect(n.outfit).toEqual(remote.outfit);
    expect(n.updatedAt).toBe(1_000);
  });

  test('같은 날 하루 기록은 획득량·횟수 각각 큰 값(상한 우회 불가)', () => {
    const m = mergeProgress(local, remote);
    expect(m.affinityDay).toEqual({
      dayKey: '2026-12-16',
      gained: 35,
      perInteraction: { pat: 3, giveBugeo: 1, walk: 1 },
    });
  });

  test('다른 날 하루 기록은 더 최근 날짜 쪽, 빈 dayKey는 가장 오래됨', () => {
    const older = {
      ...local,
      affinityDay: { dayKey: '2026-12-15', gained: 60, perInteraction: { pat: 5 } },
    };
    expect(mergeProgress(older, remote).affinityDay).toEqual(remote.affinityDay);
    expect(mergeProgress(remote, older).affinityDay).toEqual(remote.affinityDay);
    const fresh = { ...local, affinityDay: { dayKey: '', gained: 0, perInteraction: {} } };
    expect(mergeProgress(remote, fresh).affinityDay).toEqual(remote.affinityDay);
  });

  test('교환 가능한 필드는 순서를 바꿔도 같음', () => {
    const a = mergeProgress(local, remote);
    const b = mergeProgress(remote, local);
    expect([b.bugeo, b.churu, b.affinityPoints, b.updatedAt]).toEqual([
      a.bugeo,
      a.churu,
      a.affinityPoints,
      a.updatedAt,
    ]);
    for (const key of ['biteMarks', 'ownedItems', 'villageCodes', 'revealSeen'] as const) {
      expect(sorted(b[key])).toEqual(sorted(a[key]));
    }
    expect(b.bestScores).toEqual(a.bestScores);
    expect(b.affinityDay).toEqual(a.affinityDay);
    // 외형은 updatedAt 기준이라 방향과 무관하게 최신 쪽
    expect([b.nickname, b.gender, b.outfit]).toEqual([a.nickname, a.gender, a.outfit]);
  });

  test('기록이 양쪽에 없으면 빈 채로, 같은 진행을 합치면 그대로', () => {
    const empty = base({ playerId: 'x' });
    expect(mergeProgress(empty, empty).bestScores).toEqual({});
    expect(mergeProgress(remote, remote)).toEqual(remote);
  });

  test('입력을 바꾸지 않고 배열·객체를 공유하지 않음', () => {
    const l = clone(local);
    const r = clone(remote);
    const m = mergeProgress(l, r);
    expect(l).toEqual(local);
    expect(r).toEqual(remote);
    m.biteMarks.push('rightArm');
    m.outfit.top = 'changed';
    m.bestScores.patChallenge = 0;
    m.affinityDay.perInteraction.pat = 99;
    expect(l).toEqual(local);
    expect(r).toEqual(remote);
  });
});
