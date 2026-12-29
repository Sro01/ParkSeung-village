import { describe, expect, test } from 'vitest';
import { AFFINITY_SOURCES } from './affinity';
import { HOUSE_ITEM_ID } from './houses';
import { INTERACTION_IDS } from './ids';
import { createProgress, playerProgressSchema } from './progress';

describe('playerProgressSchema', () => {
  test('새 진행은 그대로 통과한다', () => {
    const p = createProgress('id-1', '고양이집사', 'female', 1000);
    expect(playerProgressSchema.parse(p)).toEqual(p);
  });

  test('모양이 틀린 값은 거부한다', () => {
    const p = createProgress('id-1', '고양이집사', 'female', 1000);
    expect(playerProgressSchema.safeParse({ ...p, bugeo: -1 }).success).toBe(false);
    expect(playerProgressSchema.safeParse({ ...p, gender: 'cat' }).success).toBe(false);
    expect(playerProgressSchema.safeParse({ ...p, playerId: '' }).success).toBe(false);
    expect(playerProgressSchema.safeParse({ ...p, biteMarks: ['tail'] }).success).toBe(false);
    expect(playerProgressSchema.safeParse({ ...p, bestScores: { golf: 1 } }).success).toBe(false);
  });

  test('보너스 받은 단계 필드가 없는 옛 저장본도 통과하고 0이 된다', () => {
    const { affinityBonusLevel: _dropped, ...old } = createProgress(
      'id-1',
      '고양이집사',
      'female',
      1000,
    );
    expect(playerProgressSchema.parse(old).affinityBonusLevel).toBe(0);
    expect(createProgress('id-1', '고양이집사', 'female', 1000).affinityBonusLevel).toBe(0);
  });

  test('석상 받은 날 필드가 없는 옛 저장본도 통과하고 빈 값이 된다', () => {
    const { statueDay: _dropped, ...old } = createProgress('id-1', '고양이집사', 'female', 1000);
    expect(playerProgressSchema.parse(old).statueDay).toBe('');
  });

  test('모르는 필드는 버린다', () => {
    const p = createProgress('id-1', '고양이집사', 'male', 1000);
    expect(playerProgressSchema.parse({ ...p, extra: 1 })).toEqual(p);
  });
});

describe('AFFINITY_SOURCES', () => {
  test('상호작용 전부와 하루 보너스 두 가지', () => {
    expect(AFFINITY_SOURCES).toEqual([...INTERACTION_IDS, 'dailyGreeting', 'findSuccess']);
  });

  test('하루 횟수 기록은 친밀도 출처만 키로 받는다', () => {
    const p = createProgress('id-1', '고양이집사', 'male', 1000);
    const perInteraction = Object.fromEntries(AFFINITY_SOURCES.map((s) => [s, 1]));
    const ok = { ...p, affinityDay: { dayKey: '2026-12-16', gained: 0, perInteraction } };
    expect(playerProgressSchema.parse(ok)).toEqual(ok);
    const bad = {
      ...p,
      affinityDay: { dayKey: '2026-12-16', gained: 0, perInteraction: { nap: 1 } },
    };
    expect(playerProgressSchema.safeParse(bad).success).toBe(false);
  });
});

describe('씅코인 이전', () => {
  const fresh = createProgress('p1', '집사', 'female', 1);

  test('coin이 없는 옛 저장은 가진 북어를 씅코인으로 바꾸고 북어는 처음 몫을 준다', () => {
    const { coin: _coin, homeLayout: _layout, ...old } = { ...fresh, bugeo: 17 };
    expect(playerProgressSchema.parse(old)).toMatchObject({ coin: 17, bugeo: 3, homeLayout: [] });
  });

  test('coin이 있으면 그대로 둔다', () => {
    const p = { ...fresh, coin: 0, bugeo: 17 };
    expect(playerProgressSchema.parse(p)).toMatchObject({ coin: 0, bugeo: 17 });
  });
});

test('산 집이 든 저장을 그대로 읽는다', () => {
  const p = createProgress('p', '주민', 'male', 0);
  const owner = { ...p, ownedItems: [...p.ownedItems, HOUSE_ITEM_ID] };
  expect(playerProgressSchema.parse(owner)).toEqual(owner);
});

test('액자를 팔기 전의 저장은 벽지·바닥을 지키고 액자는 없는 것으로 읽는다', () => {
  const p = createProgress('p', '주민', 'male', 0);
  const homeStyle = { wall: 'wall_mint', floor: 'floor_dark' };
  expect(playerProgressSchema.parse({ ...p, homeStyle }).homeStyle).toEqual({
    ...homeStyle,
    frame: 'frame_none',
  });
});

test('분신 씅질이에서 코인을 받은 판: 없는 옛 저장도 그대로 읽고, 있으면 남긴다', () => {
  const p = createProgress('p', '주민', 'male', 0);
  expect(playerProgressSchema.parse(p)).not.toHaveProperty('cloneMatchPaid');
  const paid = { ...p, cloneMatchPaid: 'match-1' };
  expect(playerProgressSchema.parse(paid)).toEqual(paid);
});
