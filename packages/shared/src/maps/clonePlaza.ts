import type { CloneMapDef } from './clone';
import { borderFences, buildBlocked, type Rect } from './grid';
import type { MapProp, PropKind, Vec2 } from './types';

// 가운데 분수 석상을 두고 네 구역마다 다른 표지(나무숲·북어 간판·덕장·돗자리)를 둬서 지도 없이도 자리를 안다
const SIZE = { widthCells: 40, depthCells: 30, cellSize: 1 };
const SOUTH = 0;
const NORTH = Math.PI;
const EAST = Math.PI / 2;
const WEST = -Math.PI / 2;

const BOWLS = [
  { x: 3.5, z: 3.5, name: '나무숲' },
  { x: 36.5, z: 3.5, name: '북어 간판' },
  { x: 3.5, z: 26.5, name: '북어 덕장' },
  { x: 36.5, z: 26.5, name: '풍선' },
] as const;

const prop = (kind: PropKind, x: number, z: number, rotY = SOUTH): MapProp => ({
  kind,
  at: { x, z },
  rotY,
});

const pad = ({ x, z }: Vec2, half: number): Rect => ({
  min: { x: x - half, z: z - half },
  max: { x: x + half, z: z + half },
});

const props: MapProp[] = [
  ...borderFences(SIZE),
  ...BOWLS.map((at) => prop('clone_bowl', at.x, at.z)),
  prop('clone_statue', 20, 15),
  prop('billboard', 20, 1.5),
  // 석상 둘레: 앞뒤는 꽃밭, 좌우는 회양목, 대각선에는 석상을 보는 벤치
  ...[18.5, 21.5].flatMap((x) => [prop('flowerbed', x, 8.5), prop('flowerbed', x, 21.5)]),
  prop('hedge', 13, 15, EAST),
  prop('hedge', 27, 15, WEST),
  prop('bench', 14, 9.5),
  prop('bench', 26, 9.5),
  prop('bench', 14, 20.5, NORTH),
  prop('bench', 26, 20.5, NORTH),
  // 북서: 나무숲. 그릇에서 가운데로 가는 대각선은 비워 잎이 화면을 덮지 않게 한다
  prop('tree', 11.5, 4.5),
  prop('tree', 5.5, 11.5),
  prop('tree', 8.5, 12.5),
  // 북동: 북어 간판과 나무
  prop('sign_bugeo', 29.5, 5.5),
  prop('tree', 33.5, 11.5),
  // 남서: 북어 덕장
  prop('clone_rack', 7, 18.5),
  prop('clone_rack', 11, 23.5),
  // 남동: 돗자리와 풍선
  prop('clone_picnic', 31, 20),
  prop('clone_balloons', 34.5, 17.5),
  prop('clone_balloons', 29.5, 25.5),
  prop('tree', 34.5, 20.5),
  prop('clone_crates', 26, 25),
  // 남쪽 가운데: 북어 가게
  prop('clone_stall', 20, 28, NORTH),
  // 전광판과 가게 양옆의 가로등
  ...[13.5, 26.5].flatMap((x) => [prop('lamp', x, 1.5), prop('lamp', x, 28.5)]),
  // 울타리에 붙은 나무와 벤치: 가장자리를 두르되 사이로 지나다닐 틈(2m 이상)을 둔다
  ...[10.5, 29.5].flatMap((x) => [prop('tree', x, 1.5), prop('tree', x, 28.5)]),
  ...[8.5, 21.5].flatMap((z) => [prop('tree', 1.5, z), prop('tree', 38.5, z)]),
  prop('bench', 1.5, 15, EAST),
  prop('bench', 38.5, 15, WEST),
];

export const CLONE_PLAZA_MAP: CloneMapDef = {
  id: 'clonePlaza',
  name: '박승마을 광장',
  indoor: false,
  ...SIZE,
  blocked: buildBlocked(SIZE, props, []),
  props,
  bowls: BOWLS,
  noSpawn: [],
  // 검은 씅질이가 잘 보이게 가운데와 길은 밝은 돌바닥
  surfaces: [
    { kind: 'grass', min: { x: 0, z: 0 }, max: { x: 40, z: 30 } },
    { kind: 'sidewalk', min: { x: 1, z: 13 }, max: { x: 39, z: 17 } },
    { kind: 'sidewalk', min: { x: 18, z: 1 }, max: { x: 22, z: 29 } },
    { kind: 'plaza', min: { x: 11, z: 6 }, max: { x: 29, z: 24 } },
    ...BOWLS.map((at) => ({ kind: 'paving' as const, ...pad(at, 2) })),
  ],
};
