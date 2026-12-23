import type { PlayerProgress } from '@psv/shared';

/** 간식 한 개의 씅코인 값 */
export const BUGEO_PRICE = 1;
export const CHURU_PRICE = 3;

function buySnack(p: PlayerProgress, snack: 'bugeo' | 'churu', price: number) {
  if (p.coin < price) return null;
  return { ...p, coin: p.coin - price, [snack]: p[snack] + 1 };
}

/** 씅코인이 모자라면 null */
export const buyBugeo = (p: PlayerProgress): PlayerProgress | null =>
  buySnack(p, 'bugeo', BUGEO_PRICE);
export const buyChuru = (p: PlayerProgress): PlayerProgress | null =>
  buySnack(p, 'churu', CHURU_PRICE);
