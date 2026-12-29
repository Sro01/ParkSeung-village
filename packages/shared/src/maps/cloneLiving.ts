import type { CloneMapDef } from './clone';
import { buildBlocked, type Rect } from './grid';
import type { MapProp, PropKind, Vec2 } from './types';

// 가구가 집채만 한 거실. 가운데 러그와 유리 탁자를 두고 큰 가구 모퉁이를 돌며 마주치게 한다
const SIZE = { widthCells: 40, depthCells: 30, cellSize: 1 };
const SOUTH = 0;
const NORTH = Math.PI;
const EAST = Math.PI / 2;
const WEST = -Math.PI / 2;

const BOWLS = [
  { x: 3.5, z: 3.5, name: '캣타워' },
  { x: 36.5, z: 3.5, name: '택배 상자' },
  { x: 3.5, z: 26.5, name: '머그컵' },
  { x: 36.5, z: 26.5, name: '스탠드 조명' },
] as const;

const TABLE: Rect = { min: { x: 16, z: 12 }, max: { x: 24, z: 18 } };
/** 탁자 밑은 다리 네 칸만 막힌다 */
const TABLE_LEGS: readonly Rect[] = [TABLE.min.x, TABLE.max.x - 1].flatMap((x) =>
  [TABLE.min.z, TABLE.max.z - 1].map((z) => ({ min: { x, z }, max: { x: x + 1, z: z + 1 } })),
);

const prop = (kind: PropKind, x: number, z: number, rotY = SOUTH): MapProp => ({
  kind,
  at: { x, z },
  rotY,
});

const pad = ({ x, z }: Vec2, half: number): Rect => ({
  min: { x: x - half, z: z - half },
  max: { x: x + half, z: z + half },
});

type WallKind = 'clone_wall' | 'clone_wall_window' | 'clone_wall_door' | 'clone_wall_photo';
const W: WallKind = 'clone_wall';
const WINDOW: WallKind = 'clone_wall_window';
const PHOTO: WallKind = 'clone_wall_photo';
const DOOR: WallKind = 'clone_wall_door';

// 5m 칸씩, 북·남은 서쪽부터, 서·동은 북쪽부터
const walls: MapProp[] = [
  ...[W, WINDOW, W, W, W, W, WINDOW, PHOTO].map((k, i) => prop(k, 2.5 + 5 * i, 0.5, SOUTH)),
  ...[W, WINDOW, PHOTO, W, W, DOOR, WINDOW, W].map((k, i) => prop(k, 2.5 + 5 * i, 29.5, NORTH)),
  ...[W, PHOTO, W, W, WINDOW, W].map((k, i) => prop(k, 0.5, 2.5 + 5 * i, EAST)),
  ...[W, WINDOW, W, W, PHOTO, W].map((k, i) => prop(k, 39.5, 2.5 + 5 * i, WEST)),
];

const props: MapProp[] = [
  ...walls,
  ...BOWLS.map((at) => prop('clone_bowl', at.x, at.z)),
  prop('clone_table', 20, 15),
  prop('clone_tv', 20, 2),
  prop('clone_sofa', 20, 24, NORTH),
  // 서쪽: 책장, 1인 소파, 캣타워
  prop('clone_bookshelf', 2, 15, EAST),
  prop('clone_armchair', 10, 15, EAST),
  prop('clone_cattower', 9.5, 7.5),
  prop('clone_shelf', 9, 21.5),
  // 동쪽: 침대와 칸막이, 택배 상자
  prop('clone_bed', 36, 15, WEST),
  prop('clone_shelf', 30, 9.5),
  prop('clone_box', 29.5, 4.5),
  // 자잘한 살림: 러그 둘레의 빈 곳을 끊어 준다
  prop('clone_cushion', 15.5, 7.5),
  prop('clone_slipper', 23.5, 7.5),
  prop('clone_yarn', 29, 20),
  prop('clone_mug', 10, 26),
  prop('clone_books', 29, 15),
  prop('clone_floorlamp', 31.5, 24.5),
  // 벽에 붙은 화분
  prop('clone_plant', 11, 2),
  prop('clone_plant', 2, 21),
  prop('clone_plant', 38, 8),
  prop('clone_plant', 29, 28),
  prop('clone_plant', 38, 21),
];

export const CLONE_LIVING_MAP: CloneMapDef = {
  id: 'cloneLiving',
  name: '이장님 댁 거실',
  indoor: true,
  ...SIZE,
  blocked: buildBlocked(SIZE, props, TABLE_LEGS),
  props,
  bowls: BOWLS,
  noSpawn: [TABLE],
  surfaces: [
    { kind: 'wood', min: { x: 0, z: 0 }, max: { x: 40, z: 30 } },
    { kind: 'rug', min: { x: 12, z: 9 }, max: { x: 28, z: 21 } },
    ...BOWLS.map((at) => ({ kind: 'rug' as const, ...pad(at, 2) })),
  ],
};
