import {
  OUTFIT_ITEMS,
  type Gender,
  type OutfitItemDef,
  type OutfitSlot,
  type PlayerProgress,
} from '@psv/shared';

/** 츄르 한 개의 북어 값(shared 상수로 옮길 후보) */
export const CHURU_PRICE = 3;

export type WardrobeError =
  | 'UNKNOWN_ITEM'
  | 'WRONG_GENDER'
  | 'WRONG_SLOT'
  | 'ALREADY_OWNED'
  | 'NOT_OWNED'
  | 'NOT_ENOUGH_BUGEO'
  | 'CANNOT_REMOVE';

export type RuleResult =
  { ok: true; progress: PlayerProgress } | { ok: false; error: WardrobeError };

const fail = (error: WardrobeError): RuleResult => ({ ok: false, error });

const fitsGender = (item: OutfitItemDef, gender: Gender) =>
  item.gender === 'any' || item.gender === gender;

/** 값이 0인 기본 옷은 사지 않아도 가진 것으로 본다 */
export function isOwned(progress: PlayerProgress, item: OutfitItemDef): boolean {
  return item.price === 0 || progress.ownedItems.includes(item.id);
}

/** 그 성별이 입을 수 있는 해당 칸의 옷(정의 순서 그대로) */
export function itemsFor(
  gender: Gender,
  slot: OutfitSlot,
  items: readonly OutfitItemDef[] = OUTFIT_ITEMS,
): OutfitItemDef[] {
  return items.filter((i) => i.slot === slot && fitsGender(i, gender));
}

export function buy(
  progress: PlayerProgress,
  itemId: string,
  items: readonly OutfitItemDef[] = OUTFIT_ITEMS,
): RuleResult {
  const item = items.find((i) => i.id === itemId);
  if (!item) return fail('UNKNOWN_ITEM');
  if (!fitsGender(item, progress.gender)) return fail('WRONG_GENDER');
  if (isOwned(progress, item)) return fail('ALREADY_OWNED');
  if (progress.bugeo < item.price) return fail('NOT_ENOUGH_BUGEO');
  return {
    ok: true,
    progress: {
      ...progress,
      bugeo: progress.bugeo - item.price,
      ownedItems: [...progress.ownedItems, item.id],
    },
  };
}

/** itemId가 null이면 벗기: 모자만 된다 */
export function wear(
  progress: PlayerProgress,
  itemId: string | null,
  slot: OutfitSlot,
  items: readonly OutfitItemDef[] = OUTFIT_ITEMS,
): RuleResult {
  if (itemId === null) {
    if (slot !== 'hat') return fail('CANNOT_REMOVE');
    return { ok: true, progress: { ...progress, outfit: { ...progress.outfit, hat: null } } };
  }
  const item = items.find((i) => i.id === itemId);
  if (!item) return fail('UNKNOWN_ITEM');
  if (item.slot !== slot) return fail('WRONG_SLOT');
  if (!fitsGender(item, progress.gender)) return fail('WRONG_GENDER');
  if (!isOwned(progress, item)) return fail('NOT_OWNED');
  return { ok: true, progress: { ...progress, outfit: { ...progress.outfit, [slot]: item.id } } };
}

export function buyChuru(progress: PlayerProgress): RuleResult {
  if (progress.bugeo < CHURU_PRICE) return fail('NOT_ENOUGH_BUGEO');
  return {
    ok: true,
    progress: { ...progress, bugeo: progress.bugeo - CHURU_PRICE, churu: progress.churu + 1 },
  };
}

/** 받침 있는 말 뒤에는 "이", 없으면 "가" */
export function withSubject(word: string): string {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  const hasFinal = code >= 0 && code <= 11171 && code % 28 !== 0;
  return `${word}${hasFinal ? '이' : '가'}`;
}
