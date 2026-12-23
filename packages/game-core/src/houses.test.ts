import { HOUSE_ITEM_ID, HOUSE_RADIUS, MAPS, type HouseResident } from '@psv/shared';
import { describe, expect, test } from 'vitest';
import { canClaimHouse, houseAction } from './houses';
import { mapSeats, SEAT_REACH_M, seatDistance } from './seats';

const ME = 'me';
const live = (homeId: string, house: number, visitors = 0): HouseResident => ({
  homeId,
  house,
  nickname: `${homeId}님`,
  visitors,
});
const neighbor = live('n3', 3, 2);
/** 12채에 한 명씩 */
const full = MAPS.parkseung.houses.map((_, i) => live(`n${i}`, i));

describe('canClaimHouse', () => {
  test('빈집은 자리가 있든 없든 된다', () => {
    expect(canClaimHouse([neighbor], ME, 0)).toBe(true);
    expect(canClaimHouse([neighbor, live(ME, 5)], ME, 0)).toBe(true);
  });

  test('이미 내 자리인 집은 다시 눌러도 된다(같이 살아도)', () => {
    expect(canClaimHouse([live(ME, 5)], ME, 5)).toBe(true);
    expect(canClaimHouse([...full, live(ME, 5)], ME, 5)).toBe(true);
  });

  test('빈집이 남아 있으면 이웃집은 안 된다', () => {
    expect(canClaimHouse([neighbor], ME, 3)).toBe(false);
    expect(canClaimHouse(full.slice(1), ME, 3)).toBe(false);
  });

  test('모두 찼고 자리가 없으면 문패가 가장 적은 집만 된다', () => {
    expect(canClaimHouse(full, ME, 3)).toBe(true);
    const crowded = [...full, live('x', 3)];
    expect(canClaimHouse(crowded, ME, 3)).toBe(false);
    expect(canClaimHouse(crowded, ME, 4)).toBe(true);
  });

  test('자리가 있으면 이웃집으로는 못 옮긴다', () => {
    expect(canClaimHouse([...full, live(ME, 5)], ME, 4)).toBe(false);
    expect(canClaimHouse([neighbor, live(ME, 5)], ME, 3)).toBe(false);
  });

  test('없는 집 번호는 안 된다', () => {
    for (const house of [-1, 12, 0.5, Number.NaN]) {
      expect(canClaimHouse([], ME, house)).toBe(false);
    }
  });
});

describe('houseAction', () => {
  const poor = { coin: 30, ownedItems: ['top_basic'] };
  const rich = { coin: 100, ownedItems: ['top_basic'] };
  const owner = { coin: 0, ownedItems: ['top_basic', HOUSE_ITEM_ID] };

  test('공개 채널(homeId 없음)에서는 장식', () => {
    expect(houseAction([], '', 0, rich)).toBeNull();
  });

  test('빈집: 산 적 없으면 사기, 모자라면 모자란 개수', () => {
    expect(houseAction([neighbor], ME, 0, rich)).toEqual({ kind: 'buy', missing: 0 });
    expect(houseAction([neighbor], ME, 0, poor)).toEqual({ kind: 'buy', missing: 70 });
  });

  test('빈집: 샀지만 자리가 없으면 정하기, 자리가 있으면 이사', () => {
    expect(houseAction([neighbor], ME, 0, owner)).toEqual({ kind: 'settle' });
    expect(houseAction([live(ME, 5)], ME, 0, owner)).toEqual({ kind: 'move' });
  });

  test('내 집은 들어가기, 이웃집은 놀러 가기', () => {
    expect(houseAction([neighbor, live(ME, 5)], ME, 5, owner)).toEqual({ kind: 'enter' });
    for (const progress of [poor, rich, owner]) {
      expect(houseAction([neighbor], ME, 3, progress)).toEqual({
        kind: 'visit',
        resident: neighbor,
      });
    }
  });

  test('자리만 잡고 값을 못 낸 사람은 그 집과 다른 빈집에서 산다', () => {
    const residents = [neighbor, live(ME, 5)];
    expect(houseAction(residents, ME, 5, rich)).toEqual({ kind: 'buy', missing: 0 });
    expect(houseAction(residents, ME, 0, poor)).toEqual({ kind: 'buy', missing: 70 });
    expect(houseAction(residents, ME, 3, rich)).toEqual({ kind: 'visit', resident: neighbor });
    expect(houseAction([...full, live(ME, 5)], ME, 5, rich)).toEqual({ kind: 'buy', missing: 0 });
  });

  test('문패가 둘 이상이면 목록, 내 집이면 내가 먼저', () => {
    const residents = [...full, live('x', 3), live(ME, 5)];
    expect(houseAction(residents, ME, 3, owner)).toEqual({
      kind: 'list',
      residents: [live('n3', 3), live('x', 3)],
      join: null,
    });
    expect(houseAction(residents, ME, 5, owner)).toEqual({
      kind: 'list',
      residents: [live(ME, 5), live('n5', 5)],
      join: null,
    });
  });

  test('모두 찼고 자리가 없으면 목록에 같이 살기: 산 적 없으면 100코인', () => {
    const list = (join: { price: number; missing: number }) => ({
      kind: 'list',
      residents: [live('n4', 4)],
      join,
    });
    expect(houseAction(full, ME, 4, owner)).toEqual(list({ price: 0, missing: 0 }));
    expect(houseAction(full, ME, 4, rich)).toEqual(list({ price: 100, missing: 0 }));
    expect(houseAction(full, ME, 4, poor)).toEqual(list({ price: 100, missing: 70 }));
  });

  test('모두 찼지만 문패가 가장 적지 않은 집은 보통의 이웃집', () => {
    // 3번만 한 명 더 살고, 나머지 중 가장 적은 집은 한 명
    expect(houseAction([...full, live('x', 3)], ME, 3, owner)).toMatchObject({
      kind: 'list',
      join: null,
    });
  });

  test('모두 찼어도 자리가 있으면 이웃집은 놀러 가기', () => {
    const residents = [...full.filter((r) => r.house !== 5), live(ME, 5)];
    expect(houseAction(residents, ME, 4, owner)).toMatchObject({ kind: 'visit' });
  });
});

test('집 버튼 범위는 벤치에 앉기 범위와 겹치지 않는다', () => {
  for (const { door } of MAPS.parkseung.houses) {
    for (const seat of mapSeats(MAPS.parkseung)) {
      expect(seatDistance(seat, door)).toBeGreaterThan(HOUSE_RADIUS + SEAT_REACH_M);
    }
  }
});
