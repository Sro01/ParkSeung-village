/** 집값(씅코인) */
export const HOUSE_PRICE = 100;
/** 집을 사면 진행의 ownedItems에 들어가는 id */
export const HOUSE_ITEM_ID = 'house';
/** 문 앞(`HouseDef.door`)에서 이 거리(m) 안이면 집 버튼이 뜬다 */
export const HOUSE_RADIUS = 2.5;

/** 박승마을의 집 한 채에 자리를 잡은 주민(문패 하나) */
export interface HouseResident {
  homeId: string;
  /** 집 번호(`MAPS.parkseung.houses`의 인덱스) */
  house: number;
  nickname: string;
  /** 지금 그 주민의 방 안에 있는 사람 수 */
  visitors: number;
}
