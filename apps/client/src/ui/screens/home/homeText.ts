import type { BuyFurnitureError } from '@psv/game-core';

export const NO_SPACE_TEXT = '빈자리가 없어요. 다른 가구를 치워 주세요';

export const BUY_ERROR_TEXT: Record<BuyFurnitureError, string> = {
  UNKNOWN_ITEM: '지금은 살 수 없어요',
  ALREADY_OWNED: '이미 가지고 있어요',
  NOT_ENOUGH_COIN: '씅코인이 모자라요',
};

/** 가구점 줄 오른쪽 버튼(폭을 맞춰 줄이 가지런하다) */
export const SHOP_ACTION = 'min-w-[5.5rem] shrink-0 px-2';
