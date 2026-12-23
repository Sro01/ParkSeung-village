import { createProgress, exposedParts, OUTFIT_ITEMS, type OutfitItemDef } from '@psv/shared';
import { CHURU_PRICE } from '@psv/game-core';
import { describe, expect, test } from 'vitest';
import {
  buy,
  buyChuru,
  isOwned,
  itemsFor,
  wear,
  withSubject,
  type RuleResult,
} from './wardrobeRules';

const base = (coin: number, gender: 'male' | 'female' = 'female') => ({
  ...createProgress('p1', '테스터', gender, 1),
  coin,
});

function ok(r: RuleResult) {
  if (!r.ok) throw new Error(`실패: ${r.error}`);
  return r.progress;
}

describe('buy', () => {
  test('씅코인이 모자라면 살 수 없다', () => {
    const r = buy(base(5), 'top_short_white');
    expect(r).toEqual({ ok: false, error: 'NOT_ENOUGH_COIN' });
  });

  test('사면 씅코인이 가격만큼 줄고 보유에 더해진다', () => {
    const p = ok(buy(base(10), 'top_short_white'));
    expect(p.coin).toBe(4);
    expect(p.ownedItems).toContain('top_short_white');
  });

  test('이미 가진 옷은 다시 살 수 없다', () => {
    const p = ok(buy(base(10), 'top_short_white'));
    expect(buy(p, 'top_short_white')).toEqual({ ok: false, error: 'ALREADY_OWNED' });
    expect(buy(base(10), 'top_basic')).toEqual({ ok: false, error: 'ALREADY_OWNED' });
  });

  test('성별이 안 맞는 옷과 없는 옷은 살 수 없다', () => {
    expect(buy(base(20, 'male'), 'bottom_skirt_pink')).toEqual({
      ok: false,
      error: 'WRONG_GENDER',
    });
    expect(buy(base(20), 'bottom_short_gym')).toEqual({ ok: false, error: 'WRONG_GENDER' });
    expect(buy(base(20), 'nothing')).toEqual({ ok: false, error: 'UNKNOWN_ITEM' });
  });
});

describe('wear', () => {
  test('반팔을 입으면 노출 부위가 양팔이다', () => {
    const bought = ok(buy(base(10), 'top_short_white'));
    const worn = ok(wear(bought, 'top_short_white', 'top'));
    expect(worn.outfit.top).toBe('top_short_white');
    expect(exposedParts(worn.outfit)).toEqual(['leftArm', 'rightArm']);
  });

  test('보유하지 않은 옷은 입을 수 없다', () => {
    expect(wear(base(99), 'top_short_white', 'top')).toEqual({ ok: false, error: 'NOT_OWNED' });
  });

  test('성별이 안 맞는 옷은 입을 수 없다(보유 중이어도)', () => {
    const p = {
      ...base(0, 'male'),
      ownedItems: ['top_basic', 'bottom_basic', 'bottom_skirt_pink'],
    };
    expect(wear(p, 'bottom_skirt_pink', 'bottom')).toEqual({ ok: false, error: 'WRONG_GENDER' });
  });

  test('칸이 다른 옷은 입을 수 없다', () => {
    const p = ok(buy(base(10), 'top_short_white'));
    expect(wear(p, 'top_short_white', 'bottom')).toEqual({ ok: false, error: 'WRONG_SLOT' });
  });

  test('모자는 벗을 수 있고 상의·하의는 벗을 수 없다', () => {
    const hat = ok(wear(ok(buy(base(10), 'hat_cap_red')), 'hat_cap_red', 'hat'));
    expect(hat.outfit.hat).toBe('hat_cap_red');
    expect(ok(wear(hat, null, 'hat')).outfit.hat).toBeNull();
    expect(wear(hat, null, 'top')).toEqual({ ok: false, error: 'CANNOT_REMOVE' });
  });

  test('값이 없는 무료 기본 옷은 사지 않아도 입을 수 있다', () => {
    const p = { ...base(0), ownedItems: [] };
    expect(ok(wear(p, 'top_basic', 'top')).outfit.top).toBe('top_basic');
  });
});

describe('buyChuru', () => {
  test('씅코인 3개로 츄르 1개를 산다', () => {
    expect(CHURU_PRICE).toBe(3);
    const p = ok(buyChuru(base(7)));
    expect(p.coin).toBe(4);
    expect(p.churu).toBe(1);
  });

  test('씅코인이 모자라면 살 수 없다', () => {
    expect(buyChuru(base(2))).toEqual({ ok: false, error: 'NOT_ENOUGH_COIN' });
  });
});

describe('itemsFor', () => {
  test('남자에게는 치마가, 여자에게는 체육복 반바지가 안 보인다', () => {
    const male = itemsFor('male', 'bottom').map((i) => i.id);
    expect(male).not.toContain('bottom_skirt_pink');
    expect(male).toContain('bottom_short_gym');
    const female = itemsFor('female', 'bottom').map((i) => i.id);
    expect(female).toContain('bottom_skirt_pink');
    expect(female).not.toContain('bottom_short_gym');
  });

  test('정의를 더하면 목록에 자동으로 나온다', () => {
    const extra: OutfitItemDef = {
      id: 'top_test_new',
      name: '새 옷',
      slot: 'top',
      shape: 'short',
      exposes: ['neck'],
      price: 2,
      gender: 'any',
      color: '#123456',
    };
    const all = [...OUTFIT_ITEMS, extra];
    expect(itemsFor('male', 'top', all).map((i) => i.id)).toContain('top_test_new');
    const p = ok(buy(base(5), 'top_test_new', all));
    expect(p.coin).toBe(3);
    expect(isOwned(p, extra)).toBe(true);
  });
});

describe('withSubject', () => {
  test('받침에 따라 이/가를 붙인다', () => {
    expect(withSubject('팔')).toBe('팔이');
    expect(withSubject('목')).toBe('목이');
    expect(withSubject('다리')).toBe('다리가');
    expect(withSubject('츄르 셔틀')).toBe('츄르 셔틀이');
  });
});
