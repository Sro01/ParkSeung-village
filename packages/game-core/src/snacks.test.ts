import { createProgress } from '@psv/shared';
import { describe, expect, test } from 'vitest';
import { BUGEO_PRICE, buyBugeo, buyChuru, CHURU_PRICE } from './snacks';

const p = (coin: number) => ({ ...createProgress('p1', '집사', 'female', 1), coin, bugeo: 0 });

describe('간식 사기', () => {
  test('씅코인을 값만큼 쓰고 간식이 하나 는다', () => {
    expect(buyBugeo(p(5))).toMatchObject({ coin: 5 - BUGEO_PRICE, bugeo: 1 });
    expect(buyChuru(p(5))).toMatchObject({ coin: 5 - CHURU_PRICE, churu: 1 });
  });

  test('씅코인이 모자라면 null', () => {
    expect(buyBugeo(p(0))).toBeNull();
    expect(buyChuru(p(CHURU_PRICE - 1))).toBeNull();
  });
});
