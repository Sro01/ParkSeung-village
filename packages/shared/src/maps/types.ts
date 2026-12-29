import type { SeatPose } from '../furniture';
import type { MapId, MinigameId } from '../ids';

/** 미터 단위. x는 동쪽(오른쪽), z는 남쪽(화면 아래)으로 커진다. 원점은 격자 북서쪽 모서리. */
export interface Vec2 {
  x: number;
  z: number;
}

export const PARKSEUNG_PROP_KINDS = [
  'gate_arch',
  'billboard',
  'sign_bugeo',
  'house_a',
  'house_b',
  'house_c',
  'tree',
  'lamp',
  'bench',
  'flowerbed',
  'fence',
  'minigame_gate',
  'clone_gate',
  'sign_dong101',
  'seungjil_statue',
] as const;
export type ParkseungPropKind = (typeof PARKSEUNG_PROP_KINDS)[number];

export const DONG101_PROP_KINDS = [
  'apt_101',
  'planter_blue',
  'parking_car',
  'pillar',
  'statue',
  'monument',
  'hedge',
  'flowerbed_pink',
  'bench',
  'tree',
  'lamp',
  'fence',
  'swing',
  'seesaw',
  'spring_rider',
  'slide_tower',
  'stairs',
  'pine',
  'pavilion',
  'sandbox',
  'exercise_walker',
  'exercise_twister',
  'exercise_pullup',
  'sign_parkseung',
] as const;
export type Dong101PropKind = (typeof DONG101_PROP_KINDS)[number];

export const XMAS_PROP_KINDS = [
  'xmas_tree',
  'gift_pile',
  'santa_sled',
  'candy_cane',
  'light_string',
  'light_canopy',
  'light_arch',
  'light_deer',
  'light_star',
  'light_snowflake',
  'light_gift',
  'pond_lights',
  'pond_lights_l',
  'xmas_arch',
  'cabin',
  'campfire',
  'log_seat',
  'stump_seat',
  'cocoa_stand',
  'snow_wall_low',
  'snow_wall_high',
  'fort_flag_red',
  'fort_flag_green',
  'snowman_dad',
  'snowman_mom',
  'snowman_kid',
  'dress_up_cart',
  'snow_drift',
  'reindeer',
  'firewood',
  'snow_pine_l',
  'snow_pine_m',
  'snow_pine_s',
  'snow_pine_lit',
  'lamp',
  'bench',
  'fence',
] as const;
export type XmasPropKind = (typeof XMAS_PROP_KINDS)[number];

/** "분신 씅질이" 전용 맵에만 있는 소품. 광장은 마을 소품(나무·벤치·울타리 등)도 함께 쓴다 */
export const CLONE_PROP_KINDS = [
  'clone_bowl',
  'clone_statue',
  'clone_stall',
  'clone_rack',
  'clone_crates',
  'clone_balloons',
  'clone_picnic',
  'clone_wall',
  'clone_wall_window',
  'clone_wall_door',
  'clone_wall_photo',
  'clone_table',
  'clone_sofa',
  'clone_armchair',
  'clone_tv',
  'clone_bookshelf',
  'clone_shelf',
  'clone_bed',
  'clone_cattower',
  'clone_plant',
  'clone_floorlamp',
  'clone_cushion',
  'clone_box',
  'clone_books',
  'clone_yarn',
  'clone_mug',
  'clone_slipper',
] as const;
export type ClonePropKind = (typeof CLONE_PROP_KINDS)[number];

/** 3D 소품 glb의 노드 이름과 1:1. */
export type PropKind = ParkseungPropKind | Dong101PropKind | XmasPropKind | ClonePropKind;

/**
 * 소품 크기(m). w는 모델 로컬 X(좌우), d는 로컬 Z(앞뒤), h는 높이. 원점은 바닥 중앙(맵에서 y = groundHeight(map, at)), 앞면은 로컬 +Z.
 * walkable이 false면 발자국(w×d 사각형이 걸치는 칸)이 격자에서 막힌다.
 */
export interface PropFootprint {
  w: number;
  d: number;
  h: number;
  walkable: boolean;
  label: string;
}

export const PROP_FOOTPRINTS: Readonly<Record<PropKind, PropFootprint>> = {
  gate_arch: {
    w: 14,
    d: 1,
    h: 5.5,
    walkable: true,
    label: '입구 아치 "박승마을" 간판(양면). 양 끝 기둥 칸은 맵이 따로 막는다',
  },
  billboard: {
    w: 8,
    d: 1,
    h: 7,
    walkable: false,
    label: '전광판(씅질이 사진 + "이장님 박씅질", 분홍→보라). 앞면 화면, 다리 2개',
  },
  sign_bugeo: {
    w: 3,
    d: 0.4,
    h: 2.6,
    walkable: false,
    label: '"북어 트릿 필수!" 나무 간판(기둥 2개)',
  },
  house_a: { w: 7, d: 7, h: 6, walkable: false, label: '블록형 집 A(빨간 박공지붕), 문은 앞면' },
  house_b: { w: 7, d: 7, h: 5.5, walkable: false, label: '블록형 집 B(갈색 지붕, 다른 벽색)' },
  house_c: { w: 7, d: 7, h: 7.5, walkable: false, label: '블록형 집 C(2층, 납작 지붕)' },
  tree: {
    w: 1,
    d: 1,
    h: 4.5,
    walkable: false,
    label: '둥근 나무(발자국은 줄기, 수관 지름 약 2.5)',
  },
  lamp: { w: 0.4, d: 0.4, h: 4, walkable: false, label: '가로등(검은 기둥 + 흰 등갓)' },
  bench: { w: 2, d: 0.6, h: 0.9, walkable: false, label: '벤치(박승마을은 분홍, 101동은 나무)' },
  flowerbed: { w: 3, d: 1, h: 0.5, walkable: false, label: '낮은 화단(꽃)' },
  fence: { w: 2, d: 0.2, h: 1, walkable: false, label: '경계 울타리 한 칸(이어 붙여 씀)' },
  minigame_gate: {
    w: 3,
    d: 1,
    h: 3.2,
    walkable: true,
    label: '미니게임 입구 아치(통과형, 간판 글자는 클라이언트가 입힘)',
  },
  clone_gate: {
    w: 3,
    d: 1,
    h: 3.8,
    walkable: true,
    label: '멀티 게임 "분신 씅질이" 입구 아치(통과형, 친구 마을에서만 보임)',
  },
  sign_dong101: {
    w: 1.2,
    d: 0.3,
    h: 2.2,
    walkable: false,
    label: '"101동 →" 이동 표지판(포털이 열려 있을 때만 보임)',
  },
  seungjil_statue: {
    w: 1.5,
    d: 1.5,
    h: 2.6,
    walkable: false,
    label: '씅질이 석상(받침대 + 앉은 검은 고양이). 하루 씅코인을 주는 자리',
  },
  apt_101: {
    w: 40,
    d: 14,
    h: 45,
    walkable: false,
    label: '배경 고층 아파트("101동" 표지), 격자 밖 북쪽',
  },
  planter_blue: { w: 1, d: 0.4, h: 0.4, walkable: false, label: '연석 위 파란 꽃 화분' },
  parking_car: { w: 2, d: 4.5, h: 1.5, walkable: false, label: '주차된 승용차(앞이 로컬 +Z)' },
  pillar: { w: 0.6, d: 0.6, h: 5, walkable: false, label: '흰 원기둥 + 금색 띠 3줄' },
  statue: { w: 1.2, d: 1.2, h: 2.6, walkable: false, label: '석상(받침대 포함)' },
  monument: { w: 1, d: 0.6, h: 2.2, walkable: false, label: '세로 표지석(글자 면이 앞)' },
  hedge: {
    w: 4,
    d: 2,
    h: 0.9,
    walkable: false,
    label: '로프 울타리 두른 회양목 화단 한 덩어리(이어 붙여 씀)',
  },
  flowerbed_pink: {
    w: 4,
    d: 2,
    h: 0.6,
    walkable: false,
    label: '분홍 꽃(꽃잔디) 화단, 짙은 나무 테두리. hedge와 같은 크기라 섞어 깐다',
  },
  swing: { w: 4, d: 2, h: 2.5, walkable: false, label: '그네(좌석 2개)' },
  seesaw: { w: 3.5, d: 0.8, h: 1, walkable: false, label: '시소' },
  spring_rider: { w: 0.8, d: 0.8, h: 1, walkable: false, label: '스프링말(노랑·빨강)' },
  slide_tower: {
    w: 8,
    d: 6,
    h: 4.5,
    walkable: false,
    label: '놀이탑: 주황·베이지 버섯지붕 2개 + 초록 터널 미끄럼틀',
  },
  stairs: {
    w: 3,
    d: 6,
    h: 2.4,
    walkable: true,
    label:
      '돌계단. 로컬 -Z(뒤)로 2.4m 올라감. 원점은 계단 한가운데 높이 1.2 지점(아래 끝 = +Z 3m·-1.2m)',
  },
  pine: { w: 1, d: 1, h: 7, walkable: false, label: '비탈 소나무(발자국은 줄기)' },
  pavilion: {
    w: 6,
    d: 5,
    h: 3.5,
    walkable: true,
    label: '정자(초록 기와지붕, 기둥 4개, 바닥 높이 0). 안으로 들어갈 수 있음',
  },
  sandbox: { w: 14, d: 8, h: 0.2, walkable: true, label: '모래터(낮은 테두리, 안으로 들어감)' },
  exercise_walker: { w: 1.5, d: 1, h: 1.8, walkable: false, label: '야외 운동기구: 걷기' },
  exercise_twister: { w: 1.5, d: 1, h: 1.6, walkable: false, label: '야외 운동기구: 허리 돌리기' },
  exercise_pullup: { w: 1.5, d: 1, h: 2.4, walkable: false, label: '야외 운동기구: 철봉' },
  sign_parkseung: { w: 1.2, d: 0.3, h: 2.2, walkable: false, label: '"박승마을 ←" 표지판' },
  xmas_tree: { w: 6, d: 6, h: 10, walkable: false, label: '광장의 큰 트리(전구·방울·별·선물)' },
  gift_pile: { w: 2, d: 1, h: 1.2, walkable: false, label: '선물 상자 더미' },
  santa_sled: { w: 2, d: 4.6, h: 2.2, walkable: false, label: '산타 썰매와 선물 자루' },
  candy_cane: { w: 0.4, d: 0.4, h: 2.3, walkable: false, label: '큰 사탕 지팡이' },
  light_string: {
    w: 7.4,
    d: 0.4,
    h: 5,
    walkable: true,
    label: '기둥 둘 사이 꼬마전구 줄. 기둥(로컬 x ±3.5) 칸은 맵이 따로 막는다',
  },
  light_canopy: {
    w: 9,
    d: 9,
    h: 8.6,
    walkable: true,
    label:
      '큰 트리 꼭대기에서 기둥 3개로 늘어지는 전구 줄. 원점은 트리에서 앞으로 5m. 기둥 칸은 맵이 따로 막는다',
  },
  light_arch: {
    w: 5.4,
    d: 0.4,
    h: 5.4,
    walkable: true,
    label: '전구 아치. 기둥(로컬 x ±2.5) 칸은 맵이 따로 막는다',
  },
  light_deer: { w: 1, d: 2, h: 2.2, walkable: false, label: '전구로 만든 사슴(머리가 로컬 +Z)' },
  light_star: { w: 2.6, d: 0.6, h: 2.9, walkable: false, label: '전구로 만든 큰 별' },
  light_snowflake: { w: 2.6, d: 0.6, h: 2.9, walkable: false, label: '전구로 만든 큰 눈꽃' },
  light_gift: { w: 1, d: 1, h: 1.2, walkable: false, label: '빛나는 선물 상자' },
  pond_lights: {
    w: 13,
    d: 10,
    h: 0.5,
    walkable: true,
    label: '땅에 꽂아 두른 낮은 전구 고리(눈사람 마당)',
  },
  pond_lights_l: {
    w: 19.5,
    d: 15,
    h: 0.5,
    walkable: true,
    label: '땅에 꽂아 두른 낮은 전구 고리(언 연못)',
  },
  xmas_arch: {
    w: 6,
    d: 1,
    h: 6.7,
    walkable: true,
    label:
      '필기체 "Merry Christmas" 네온을 건 입구 아치(양면). 기둥(로컬 x ±2.5) 칸은 맵이 따로 막는다',
  },
  cabin: { w: 6, d: 5, h: 5.4, walkable: false, label: '눈 덮인 통나무 오두막' },
  campfire: { w: 2, d: 2, h: 1.6, walkable: false, label: '돌을 두른 큰 모닥불' },
  log_seat: { w: 2, d: 0.6, h: 0.46, walkable: false, label: '통나무 의자(2인)' },
  stump_seat: { w: 0.7, d: 0.7, h: 0.46, walkable: false, label: '그루터기 의자(1인)' },
  cocoa_stand: {
    w: 4,
    d: 2,
    h: 3.4,
    walkable: false,
    label: '핫초코 가판대(줄무늬 천막, 냄비, 머그컵)',
  },
  snow_wall_low: { w: 3, d: 1, h: 1.1, walkable: false, label: '눈 요새 낮은 벽(머리가 보임)' },
  snow_wall_high: { w: 3, d: 1, h: 1.9, walkable: false, label: '눈 요새 높은 벽(키를 가림)' },
  fort_flag_red: { w: 0.6, d: 0.6, h: 3.4, walkable: false, label: '눈 요새 빨간 깃발' },
  fort_flag_green: { w: 0.6, d: 0.6, h: 3.4, walkable: false, label: '눈 요새 초록 깃발' },
  snowman_dad: { w: 1, d: 1, h: 2.2, walkable: false, label: '본보기 눈사람(신사 모자)' },
  snowman_mom: { w: 1, d: 1, h: 2.2, walkable: false, label: '본보기 눈사람(산타 모자)' },
  snowman_kid: { w: 0.8, d: 0.8, h: 1.2, walkable: false, label: '본보기 꼬마 눈사람(고양이 귀)' },
  dress_up_cart: {
    w: 2,
    d: 1,
    h: 1.5,
    walkable: false,
    label: '눈사람 꾸미기 수레(모자·목도리·당근·나뭇가지)',
  },
  snow_drift: { w: 2, d: 1, h: 0.5, walkable: false, label: '눈 더미' },
  reindeer: { w: 1, d: 2, h: 2, walkable: false, label: '순록(머리가 로컬 +Z)' },
  firewood: { w: 2, d: 1, h: 1.1, walkable: false, label: '눈 덮인 장작더미' },
  snow_pine_l: { w: 3, d: 3, h: 7, walkable: false, label: '눈 덮인 침엽수(큰 것)' },
  snow_pine_m: { w: 2, d: 2, h: 5, walkable: false, label: '눈 덮인 침엽수(중간)' },
  snow_pine_s: { w: 1, d: 1, h: 2.6, walkable: false, label: '눈 덮인 침엽수(작은 것)' },
  snow_pine_lit: { w: 2, d: 2, h: 5, walkable: false, label: '전구를 감은 침엽수' },
  clone_bowl: {
    w: 1,
    d: 1,
    h: 0.6,
    walkable: true,
    label: '북어 그릇(황금 북어 + 바닥 고리 + 위에 뜬 북어 표시). 길을 막지 않는다',
  },
  clone_statue: {
    w: 4,
    d: 4,
    h: 5.6,
    walkable: false,
    label: '광장 가운데 분수대 위의 금빛 이장님 석상',
  },
  clone_stall: { w: 6, d: 2, h: 3.8, walkable: false, label: '북어 가게(줄무늬 천막 가판대)' },
  clone_rack: { w: 4, d: 1, h: 2.6, walkable: false, label: '북어 덕장(틀에 널어 말리는 북어)' },
  clone_crates: { w: 2, d: 2, h: 1.6, walkable: false, label: '북어 궤짝 더미' },
  clone_balloons: { w: 1, d: 1, h: 4.2, walkable: false, label: '풍선 다발' },
  clone_picnic: { w: 4, d: 4, h: 0.1, walkable: true, label: '돗자리(밟고 지나감)' },
  clone_wall: {
    w: 5,
    d: 1,
    h: 9,
    walkable: false,
    label: '거실 벽 한 칸. 안쪽(+Z)에서만 보이는 한 겹이라 밖으로 나간 카메라를 가리지 않는다',
  },
  clone_wall_window: { w: 5, d: 1, h: 9, walkable: false, label: '거실 벽: 창문' },
  clone_wall_door: { w: 5, d: 1, h: 9, walkable: false, label: '거실 벽: 문' },
  clone_wall_photo: { w: 5, d: 1, h: 9, walkable: false, label: '거실 벽: 씅질이 액자' },
  clone_table: {
    w: 8,
    d: 6,
    h: 3,
    walkable: true,
    label: '유리 탁자(속이 비친다). 밑으로 지나다니고, 네 다리 칸은 맵이 따로 막는다',
  },
  clone_sofa: { w: 12, d: 4, h: 4.2, walkable: false, label: '집채만 한 소파' },
  clone_armchair: { w: 4, d: 4, h: 3.6, walkable: false, label: '1인 소파' },
  clone_tv: { w: 10, d: 2, h: 7, walkable: false, label: 'TV장과 텔레비전' },
  clone_bookshelf: { w: 6, d: 2, h: 7.5, walkable: false, label: '책장' },
  clone_shelf: { w: 6, d: 1, h: 3.4, walkable: false, label: '낮은 칸막이 선반' },
  clone_bed: { w: 6, d: 6, h: 3.4, walkable: false, label: '침대(머리판이 로컬 -Z)' },
  clone_cattower: { w: 3, d: 3, h: 7, walkable: false, label: '캣타워' },
  clone_plant: { w: 2, d: 2, h: 4.8, walkable: false, label: '큰 화분' },
  clone_floorlamp: { w: 1, d: 1, h: 7, walkable: false, label: '키 큰 스탠드' },
  clone_cushion: { w: 3, d: 3, h: 1, walkable: false, label: '큰 방석' },
  clone_box: { w: 3, d: 3, h: 2.2, walkable: false, label: '닫힌 택배 상자(속에 못 들어감)' },
  clone_books: { w: 2, d: 2, h: 1.5, walkable: false, label: '쌓인 책' },
  clone_yarn: { w: 2, d: 2, h: 2, walkable: false, label: '큰 털실 뭉치' },
  clone_mug: { w: 2, d: 2, h: 2.2, walkable: false, label: '큰 머그컵' },
  clone_slipper: { w: 3, d: 3, h: 0.9, walkable: false, label: '슬리퍼 한 켤레' },
};

export interface PropSeat {
  /** 소품 원점에서의 거리(m). 앞면은 로컬 +Z */
  x: number;
  z: number;
  /** 앉는 면의 높이(소품 바닥 기준) */
  y: number;
  pose: Exclude<SeatPose, 'lie'>;
}

/** 앉을 수 있는 소품의 자리. 소품 glb에서 잰 값이라 모델을 바꾸면 함께 고친다 */
export const PROP_SEATS: Partial<Readonly<Record<PropKind, readonly PropSeat[]>>> = {
  // 앉는 면이 분홍 벤치는 0.50, 나무 벤치는 0.46이라 가운데 값을 쓴다
  bench: [
    { x: -0.5, z: 0.05, y: 0.48, pose: 'sit' },
    { x: 0.5, z: 0.05, y: 0.48, pose: 'sit' },
  ],
  log_seat: [
    { x: -0.5, z: 0, y: 0.46, pose: 'sit' },
    { x: 0.5, z: 0, y: 0.46, pose: 'sit' },
  ],
  stump_seat: [{ x: 0, z: 0, y: 0.46, pose: 'sit' }],
  swing: [
    { x: -0.9, z: 0, y: 0.505, pose: 'swing' },
    { x: 0.9, z: 0, y: 0.505, pose: 'swing' },
  ],
};

/** 그넷줄이 매달린 축(로컬 x축 방향, z = 0)의 높이(소품 바닥 기준) */
export const SWING_PIVOT_Y = 2.38;

export interface MapProp {
  kind: PropKind;
  /** 소품 원점(바닥 중앙) 위치 */
  at: Vec2;
  /** 라디안, +Y축 회전(three.js와 같음). 0이면 앞면이 남쪽(+z), π/2면 동쪽(+x). 90도 단위만 쓴다 */
  rotY: number;
}

/** 지면 칠하기(사각형, 뒤에 온 것이 위에 덮임). 통행과는 무관한 그림 정보 */
export const SURFACE_KINDS = [
  'grass',
  'road',
  'sidewalk',
  'plaza',
  'paving',
  'sand',
  'dirt',
  'slope',
  'parking',
  'snow',
  'snowPath',
  'ice',
  'wood',
  'rug',
] as const;
export type SurfaceKind = (typeof SURFACE_KINDS)[number];

export interface Surface {
  kind: SurfaceKind;
  min: Vec2;
  max: Vec2;
}

export interface Stairs {
  /** 계단 아래 끝 가운데(높이 0) */
  from: Vec2;
  /** 계단 위 끝 가운데(높이 topY) */
  to: Vec2;
  topY: number;
}

/** 분양하는 집 한 채 */
export interface HouseDef {
  /** 문 앞에 서는 자리(통행 칸). 집 버튼 거리를 재는 곳이고, 집에서 나오면 여기 선다 */
  door: Vec2;
  /** 문패 앞면의 가운데(문 차양 위, 벽 바로 앞) */
  sign: Vec2 & { y: number };
  /** 집 앞면이 보는 방향(라디안). 문을 등지고 선 주민의 ry와 문패 앞면이 모두 이 값이다 */
  rotY: number;
}

/** 포털로 가는 맵. 마이룸은 박승마을의 집 문으로만 들어간다 */
export type PortalMap = Exclude<MapId, 'myroom'>;

/** 걸을 수 있는 곳을 재는 데 필요한 칸 */
export interface WalkGrid {
  widthCells: number;
  depthCells: number;
  cellSize: number;
  /** 행(z)마다 '#'=막힘 '.'=통행, 길이 widthCells. blocked[cz][cx] */
  blocked: readonly string[];
}

/** 걷고 그리는 데 필요한 칸. 마을 맵(MapDef)과 게임 맵(CloneMapDef)이 함께 갖는다 */
export interface MapScenery extends WalkGrid {
  heightAt?: 'flat' | { stairs: Stairs };
  props: readonly MapProp[];
  surfaces: readonly Surface[];
}

/** 문·포털처럼 지나온 사람이 등지고 서는 자리 */
export interface GateSpot {
  /** 통행 칸 */
  at: Vec2;
  /** 등졌을 때 보는 쪽(맵 안쪽, 라디안) */
  rotY: number;
}

export interface MapDef extends MapScenery {
  id: MapId;
  spawn: Vec2;
  minigameEntrances: readonly { minigame: MinigameId; at: Vec2 }[];
  /** 씅질이가 하루를 보내는 이름 있는 자리 */
  catSpots: Readonly<Record<string, Vec2>>;
  hideSpots: readonly Vec2[];
  /** 인덱스 = 장식 slot(VILLAGE_DECORATIONS). 장식은 충돌이 없다 */
  decorationSlots: readonly Vec2[];
  /** 하루 씅코인을 주는 씅질이 석상 자리. 없는 맵은 null */
  statue: Vec2 | null;
  /** 다른 맵으로 가는 자리(통행 칸). 열림 조건은 클라이언트·서버가 판단 */
  portals: readonly {
    to: PortalMap;
    at: Vec2;
    /** 포털을 등졌을 때 보는 쪽(맵 안쪽). 넘어온 사람이 이쪽 바로 앞에 이 방향으로 선다 */ rotY: number;
    /** 행동 버튼이 뜨는 거리(m). 없으면 기본값 */ radius?: number;
    /** 이벤트 동안에만 열리는 포털. 반전 여부와는 무관하다 */ event?: true;
  }[];
  /** 분양하는 집. 인덱스 = 집 번호. 없는 맵은 [] */
  houses: readonly HouseDef[];
  /** 눈 놀이(눈싸움·눈사람)를 하는 맵만. warm = 눈덩이에 맞지 않는 따뜻한 자리 */
  snow?: { warm: readonly { at: Vec2; radius: number }[] };
  /** 따뜻한 간식이 있는 맵만. fire = 마시멜로를 굽는 모닥불 가운데, cocoa = 핫초코를 받는 자리(통행 칸) */
  treats?: { fire: Vec2; cocoa: Vec2 };
  /** 멀티 미니게임 "분신 씅질이" 입구 아치. 친구 마을에서만 열린다 */
  cloneGate?: GateSpot;
}
