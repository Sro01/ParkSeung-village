import { z } from 'zod';
import type { Vec2 } from './maps/types';

export const FURNITURE_CATEGORIES = ['rest', 'table', 'storage', 'deco', 'cat'] as const;
export type FurnitureCategory = (typeof FURNITURE_CATEGORIES)[number];

export interface FurnitureDef {
  id: string;
  name: string;
  category: FurnitureCategory;
  /** 돌리지 않았을 때 차지하는 칸 수(1칸 = 1m). w는 x, d는 z. 앞면은 +z(문 쪽) */
  w: number;
  d: number;
  /** 씅코인 가격 */
  price: number;
  /** false면 바닥에 까는 것: 밟고 지나가고 그 위에 다른 가구를 놓을 수 있다 */
  solid: boolean;
  /** 씅질이가 올라앉는 윗면 높이(m). null이면 못 올라간다 */
  perch: number | null;
  /** 주민이 앉거나 눕는 자리. 돌리지 않은 가구 가운데에서의 거리(m), 높이는 perch */
  seats?: readonly FurnitureSeat[];
  /** 곁에서 켜고 끌 수 있다 */
  switchable?: true;
  /** 가구점에 보이는 한 줄: 씅질이와 주민이 실제로 할 수 있는 것 */
  note: string;
  /** 초대한 씅질이가 쓰는 자리. 돌리지 않은 가구 가운데에서의 거리(m) */
  catUses?: readonly FurnitureCatUse[];
}

export type SeatPose = 'sit' | 'lie' | 'swing';

export interface FurnitureSeat {
  x: number;
  z: number;
  pose: Exclude<SeatPose, 'swing'>;
}

/** rest: 윗면에 올라가 쉰다, inside: 앞(+z)으로 난 입구로 들어간다, scratch: 옆에서 기둥을 긁는다 */
export type CatAct = 'rest' | 'inside' | 'scratch';

export interface FurnitureCatUse {
  x: number;
  z: number;
  act: CatAct;
}

// id는 진행의 ownedItems에 옷과 함께 들어가므로 furn_로 시작한다
export const FURNITURE = [
  {
    id: 'furn_cushion',
    name: '동그란 방석',
    category: 'rest',
    w: 1,
    d: 1,
    price: 3,
    solid: true,
    perch: 0.18,
    seats: [{ x: 0, z: 0, pose: 'sit' }],
    note: '앉을 수 있어요. 비어 있으면 씅질이가 쉬어요',
    catUses: [{ x: 0, z: 0, act: 'rest' }],
  },
  {
    id: 'furn_chair',
    name: '나무 의자',
    category: 'rest',
    w: 1,
    d: 1,
    price: 4,
    solid: true,
    perch: 0.48,
    seats: [{ x: 0, z: 0, pose: 'sit' }],
    note: '앉을 수 있어요. 비워 두면 씅질이가 올라와요',
    catUses: [{ x: 0, z: 0, act: 'rest' }],
  },
  {
    id: 'furn_armchair',
    name: '1인 소파',
    category: 'rest',
    w: 1,
    d: 1,
    price: 10,
    solid: true,
    perch: 0.45,
    seats: [{ x: 0, z: 0, pose: 'sit' }],
    note: '푹 앉는 자리. 비워 두면 씅질이가 차지해요',
    catUses: [{ x: 0, z: 0, act: 'rest' }],
  },
  {
    id: 'furn_sofa',
    name: '긴 소파',
    category: 'rest',
    w: 3,
    d: 1,
    price: 16,
    solid: true,
    perch: 0.45,
    seats: [
      { x: -0.8, z: 0, pose: 'sit' },
      { x: 0, z: 0, pose: 'sit' },
      { x: 0.8, z: 0, pose: 'sit' },
    ],
    note: '셋이 앉아요. 빈자리에 씅질이가 와서 쉬어요',
    catUses: [
      { x: -0.8, z: 0, act: 'rest' },
      { x: 0, z: 0, act: 'rest' },
      { x: 0.8, z: 0, act: 'rest' },
    ],
  },
  {
    id: 'furn_bed',
    name: '포근한 침대',
    category: 'rest',
    w: 2,
    d: 3,
    price: 20,
    solid: true,
    perch: 0.55,
    seats: [
      { x: -0.5, z: 0, pose: 'lie' },
      { x: 0.5, z: 0, pose: 'lie' },
    ],
    note: '둘이 누워요. 씅질이는 옆이나 발치에서 쉬어요',
    catUses: [
      { x: -0.5, z: 0, act: 'rest' },
      { x: 0.5, z: 0, act: 'rest' },
      { x: 0, z: 1.05, act: 'rest' },
    ],
  },
  {
    id: 'furn_low_table',
    name: '나무 밥상',
    category: 'table',
    w: 2,
    d: 1,
    price: 6,
    solid: true,
    perch: 0.38,
    note: '씅질이가 밥상 위에 올라가 쉬어요',
    catUses: [{ x: 0, z: 0, act: 'rest' }],
  },
  {
    id: 'furn_desk',
    name: '책상',
    category: 'table',
    w: 2,
    d: 1,
    price: 10,
    solid: true,
    perch: 0.75,
    note: '씅질이가 책상 위에 올라가 쉬어요',
    catUses: [{ x: 0, z: 0, act: 'rest' }],
  },
  {
    id: 'furn_kotatsu',
    name: '이불 밥상',
    category: 'table',
    w: 2,
    d: 2,
    price: 24,
    solid: true,
    perch: 0.45,
    note: '씅질이가 폭신한 이불 위에서 쉬어요',
    catUses: [{ x: 0, z: 0, act: 'rest' }],
  },
  {
    id: 'furn_bookshelf',
    name: '책장',
    category: 'storage',
    w: 2,
    d: 1,
    price: 12,
    solid: true,
    perch: null,
    note: '장식이에요. 씅질이는 쓰지 않아요',
  },
  {
    id: 'furn_wardrobe',
    name: '나무 옷장',
    category: 'storage',
    w: 2,
    d: 1,
    price: 14,
    solid: true,
    perch: null,
    note: '장식이에요. 옷은 메뉴의 옷장에서 갈아입어요',
  },
  {
    id: 'furn_fridge',
    name: '냉장고',
    category: 'storage',
    w: 1,
    d: 1,
    price: 15,
    solid: true,
    perch: null,
    note: '장식이에요. 씅질이는 쓰지 않아요',
  },
  {
    id: 'furn_plant',
    name: '초록 화분',
    category: 'deco',
    w: 1,
    d: 1,
    price: 5,
    solid: true,
    perch: null,
    note: '장식이에요. 씅질이는 건드리지 않아요',
  },
  {
    id: 'furn_rug_long',
    name: '줄무늬 러그',
    category: 'deco',
    w: 3,
    d: 2,
    price: 5,
    solid: false,
    perch: null,
    note: '밟고 다니는 장식. 위에 가구도 놓을 수 있어요',
  },
  {
    id: 'furn_rug_round',
    name: '동그란 러그',
    category: 'deco',
    w: 3,
    d: 3,
    price: 6,
    solid: false,
    perch: null,
    note: '밟고 다니는 장식. 위에 가구도 놓을 수 있어요',
  },
  {
    id: 'furn_lamp',
    name: '스탠드 조명',
    category: 'deco',
    w: 1,
    d: 1,
    price: 7,
    solid: true,
    perch: null,
    switchable: true,
    note: '켜고 끌 수 있어요. 씅질이는 쓰지 않아요',
  },
  {
    id: 'furn_fishbowl',
    name: '금붕어 어항',
    category: 'deco',
    w: 1,
    d: 1,
    price: 9,
    solid: true,
    perch: null,
    note: '장식이에요. 씅질이는 금붕어를 노리지 않아요',
  },
  {
    id: 'furn_tv',
    name: '텔레비전',
    category: 'deco',
    w: 2,
    d: 1,
    price: 18,
    solid: true,
    perch: null,
    switchable: true,
    note: '켜고 끌 수 있어요. 씅질이는 쓰지 않아요',
  },
  {
    id: 'furn_scratcher',
    name: '스크래처 기둥',
    category: 'cat',
    w: 1,
    d: 1,
    price: 6,
    solid: true,
    perch: null,
    note: '씅질이가 기둥을 긁어요. 옆 칸을 비워 두세요',
    catUses: [{ x: 0, z: 0, act: 'scratch' }],
  },
  {
    id: 'furn_cat_house',
    name: '숨숨집',
    category: 'cat',
    w: 1,
    d: 1,
    price: 12,
    solid: true,
    perch: null,
    note: '씅질이가 들어가 쉬어요. 입구 앞을 비워 두세요',
    catUses: [{ x: 0, z: 0, act: 'inside' }],
  },
  {
    id: 'furn_cat_tower',
    name: '캣타워',
    category: 'cat',
    w: 1,
    d: 1,
    price: 22,
    solid: true,
    perch: 1.4,
    note: '씅질이가 꼭대기에 올라가 쉬어요',
    catUses: [{ x: 0, z: 0, act: 'rest' }],
  },
  {
    id: 'furn_statue',
    name: '작은 이장님 석상',
    category: 'cat',
    w: 1,
    d: 1,
    price: 30,
    solid: true,
    perch: null,
    note: '장식이에요. 이 석상은 씅코인을 주지 않아요',
  },
  {
    id: 'furn_billboard',
    name: '작은 이장님 전광판',
    category: 'cat',
    w: 2,
    d: 1,
    price: 35,
    solid: true,
    perch: null,
    switchable: true,
    note: '켜고 끌 수 있어요. 씅질이는 쓰지 않아요',
  },
] as const satisfies readonly FurnitureDef[];

export type FurnitureId = (typeof FURNITURE)[number]['id'];

const BY_ID: ReadonlyMap<string, FurnitureDef & { id: FurnitureId }> = new Map(
  FURNITURE.map((f) => [f.id, f]),
);

/** 방 전체 불의 스위치 id(가구의 스위치는 가구 id) */
export const ROOM_LIGHT_ID = 'room';

export function furnitureDef(id: string): (FurnitureDef & { id: FurnitureId }) | undefined {
  return BY_ID.get(id);
}

/** 90도 단위 회전 횟수. three.js rotation.y = rot × π/2 (1이면 앞면이 +x) */
export type FurnitureRot = 0 | 1 | 2 | 3;

export interface PlacedFurniture {
  id: string;
  /** 돌린 뒤 차지하는 칸들의 북서쪽 칸(방 격자 좌표) */
  x: number;
  z: number;
  rot: FurnitureRot;
}

const MAX_PLACED = 40;

/** 모양만 본다. 겹침·문 앞 같은 배치 규칙은 game-core의 `sanitizeLayout`이 거른다 */
export const homeLayoutSchema = z
  .array(
    z.object({
      id: z.string().max(32),
      x: z.number().int().min(0).max(63),
      z: z.number().int().min(0).max(63),
      rot: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
    }) satisfies z.ZodType<PlacedFurniture>,
  )
  .max(MAX_PLACED);

/** 돌린 뒤의 칸 수 */
export function furnitureSize(
  def: Pick<FurnitureDef, 'w' | 'd'>,
  rot: FurnitureRot,
): { w: number; d: number } {
  return rot % 2 === 1 ? { w: def.d, d: def.w } : { w: def.w, d: def.d };
}

/** 차지하는 사각형의 가운데(m). 가구 모델의 원점을 여기에 둔다 */
export function furnitureCenter(item: PlacedFurniture): Vec2 {
  const def = furnitureDef(item.id);
  const { w, d } = def ? furnitureSize(def, item.rot) : { w: 1, d: 1 };
  return { x: item.x + w / 2, z: item.z + d / 2 };
}
