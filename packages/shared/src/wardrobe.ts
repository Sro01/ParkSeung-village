import { BODY_PARTS } from './ids';
import type { BodyPart, Gender } from './ids';

export type OutfitSlot = 'top' | 'bottom' | 'hat';
export type GarmentShape = 'long' | 'short';
export type HatShape = 'cap' | 'beanie' | 'straw';

interface OutfitItemBase {
  id: string;
  name: string;
  exposes: readonly BodyPart[];
  price: number;
  gender: Gender | 'any';
  color: string;
}

export type OutfitItemDef =
  | (OutfitItemBase & { slot: 'top' | 'bottom'; shape: GarmentShape })
  | (OutfitItemBase & { slot: 'hat'; shape: HatShape });

export interface Outfit {
  top: string;
  bottom: string;
  hat: string | null;
}

const ARMS: readonly BodyPart[] = ['leftArm', 'rightArm'];
const LEGS: readonly BodyPart[] = ['leftLeg', 'rightLeg'];

// 기본 긴팔은 목까지 덮는다. 목 자국은 브이넥 상의를 입어야 얻는다.
export const OUTFIT_ITEMS: readonly OutfitItemDef[] = [
  {
    id: 'top_basic',
    name: '기본 긴팔',
    slot: 'top',
    shape: 'long',
    exposes: [],
    price: 0,
    gender: 'any',
    color: '#e8e4da',
  },
  {
    id: 'top_long_red',
    name: '빨간 긴팔',
    slot: 'top',
    shape: 'long',
    exposes: [],
    price: 4,
    gender: 'any',
    color: '#c8453b',
  },
  {
    id: 'top_vneck_long',
    name: '브이넥 니트',
    slot: 'top',
    shape: 'long',
    exposes: ['neck'],
    price: 8,
    gender: 'any',
    color: '#8a6f9e',
  },
  {
    id: 'top_short_white',
    name: '흰 반팔',
    slot: 'top',
    shape: 'short',
    exposes: ARMS,
    price: 6,
    gender: 'any',
    color: '#f7f7f2',
  },
  {
    id: 'top_short_yellow',
    name: '노란 반팔',
    slot: 'top',
    shape: 'short',
    exposes: ARMS,
    price: 6,
    gender: 'any',
    color: '#f2c94c',
  },
  {
    id: 'top_vneck_short',
    name: '브이넥 반팔',
    slot: 'top',
    shape: 'short',
    exposes: [...ARMS, 'neck'],
    price: 12,
    gender: 'any',
    color: '#6fb7a8',
  },
  {
    id: 'bottom_basic',
    name: '기본 긴바지',
    slot: 'bottom',
    shape: 'long',
    exposes: [],
    price: 0,
    gender: 'any',
    color: '#3b4a6b',
  },
  {
    id: 'bottom_long_denim',
    name: '청바지',
    slot: 'bottom',
    shape: 'long',
    exposes: [],
    price: 4,
    gender: 'any',
    color: '#4f78a8',
  },
  {
    id: 'bottom_short_khaki',
    name: '카키 반바지',
    slot: 'bottom',
    shape: 'short',
    exposes: LEGS,
    price: 6,
    gender: 'any',
    color: '#8c8455',
  },
  {
    id: 'bottom_short_gym',
    name: '체육복 반바지',
    slot: 'bottom',
    shape: 'short',
    exposes: LEGS,
    price: 6,
    gender: 'male',
    color: '#2f5fbf',
  },
  {
    id: 'bottom_skirt_pink',
    name: '분홍 치마',
    slot: 'bottom',
    shape: 'short',
    exposes: LEGS,
    price: 8,
    gender: 'female',
    color: '#e89ab0',
  },
  {
    id: 'hat_cap_red',
    name: '빨간 모자',
    slot: 'hat',
    shape: 'cap',
    exposes: [],
    price: 5,
    gender: 'any',
    color: '#d0453a',
  },
  {
    id: 'hat_cap_navy',
    name: '남색 모자',
    slot: 'hat',
    shape: 'cap',
    exposes: [],
    price: 5,
    gender: 'any',
    color: '#2c3e66',
  },
  {
    id: 'hat_beanie_black',
    name: '검정 비니',
    slot: 'hat',
    shape: 'beanie',
    exposes: [],
    price: 7,
    gender: 'any',
    color: '#22232a',
  },
  {
    id: 'hat_beanie_mint',
    name: '민트 비니',
    slot: 'hat',
    shape: 'beanie',
    exposes: [],
    price: 7,
    gender: 'any',
    color: '#9fd8c8',
  },
  {
    id: 'hat_straw',
    name: '밀짚모자',
    slot: 'hat',
    shape: 'straw',
    exposes: [],
    price: 10,
    gender: 'any',
    color: '#e0c27a',
  },
];

export const DEFAULT_OUTFIT: Readonly<Outfit> = {
  top: 'top_basic',
  bottom: 'bottom_basic',
  hat: null,
};

export function exposedParts(outfit: Outfit): BodyPart[] {
  const worn = new Set([outfit.top, outfit.bottom, outfit.hat]);
  const exposed = new Set<BodyPart>();
  for (const item of OUTFIT_ITEMS) {
    if (worn.has(item.id)) item.exposes.forEach((part) => exposed.add(part));
  }
  return BODY_PARTS.filter((part) => exposed.has(part));
}
