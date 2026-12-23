import {
  HOUSE_ITEM_ID,
  HOUSE_PRICE,
  MAPS,
  type HouseResident,
  type PlayerProgress,
} from '@psv/shared';

type Seat = Pick<HouseResident, 'homeId' | 'house'>;

/**
 * 그 집에 문패를 걸 수 있는지. 서버의 자리 잡기와 화면의 버튼이 함께 쓴다.
 * 빈집이거나 이미 내 자리면 된다. 자리가 없는 사람은 모두 찼을 때 문패가 가장 적은 집에서 같이 산다.
 */
export function canClaimHouse(residents: readonly Seat[], homeId: string, house: number): boolean {
  const plates = MAPS.parkseung.houses.map((_, i) => residents.filter((r) => r.house === i).length);
  const here = plates[house];
  if (here === undefined) return false;
  if (here === 0) return true;
  const mine = residents.find((r) => r.homeId === homeId);
  return mine ? mine.house === house : here === Math.min(...plates);
}

/** 집 앞 버튼. missing은 모자란 씅코인 수(0이면 누를 수 있다) */
export type HouseAction =
  /** 이 집 사기 · HOUSE_PRICE */
  | { kind: 'buy'; missing: number }
  /** 이 집으로 정하기(무료) */
  | { kind: 'settle' }
  /** 이 집으로 이사하기(무료) */
  | { kind: 'move' }
  /** 내 집 들어가기 */
  | { kind: 'enter' }
  /** ○○네 놀러 가기 */
  | { kind: 'visit'; resident: HouseResident }
  /** 집 들어가기: 사는 사람 목록(내 집이면 내가 먼저). join이 있으면 아래에 "여기 같이 살기" */
  | {
      kind: 'list';
      residents: readonly HouseResident[];
      join: { price: number; missing: number } | null;
    };

/**
 * 집 앞에 섰을 때의 버튼. residents는 이 마을에 자리를 잡은 모든 주민, homeId는 내 것이다.
 * homeId가 ''이면(공개 채널) 집은 장식이라 null. 쫓기는 중·씅질이 우선은 부르는 쪽이 정한다.
 */
export function houseAction(
  residents: readonly HouseResident[],
  homeId: string,
  house: number,
  { coin, ownedItems }: Pick<PlayerProgress, 'coin' | 'ownedItems'>,
): HouseAction | null {
  if (homeId === '') return null;
  const bought = ownedItems.includes(HOUSE_ITEM_ID);
  const price = bought ? 0 : HOUSE_PRICE;
  const missing = Math.max(0, price - coin);
  const seat = residents.find((r) => r.homeId === homeId);
  const here = residents.filter((r) => r.house === house);
  const mine = here.find((r) => r.homeId === homeId);

  // 자리만 잡고 답을 못 받아 값을 안 낸 사람은 자기 자리에서도 다시 산다
  if (!bought && (here.length === 0 || mine)) return { kind: 'buy', missing };
  if (here.length === 0) return { kind: seat ? 'move' : 'settle' };

  const canJoin = !seat && canClaimHouse(residents, homeId, house);
  const [first] = here;
  if (first && here.length === 1 && !canJoin) {
    return mine ? { kind: 'enter' } : { kind: 'visit', resident: first };
  }
  return {
    kind: 'list',
    residents: mine ? [mine, ...here.filter((r) => r !== mine)] : here,
    join: canJoin ? { price, missing } : null,
  };
}
