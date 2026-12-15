import { borderFences, buildBlocked } from './grid';
import type { Dong101PropKind, MapDef, MapProp, Stairs } from './types';

// 북쪽(위)부터 윗단 → 소나무 비탈(계단) → 놀이터 → 통로 → 마을 로비 → 연석·도로 (스펙 5.6 구조도)
const SIZE = { widthCells: 48, depthCells: 64, cellSize: 1 };
const SLOPE_TOP_Z = 12;
const SLOPE_BOTTOM_Z = 18;
const PLAYGROUND_END_Z = 38;
const LOBBY_Z = 44;
const CURB_Z = 57;
const ROAD_Z = 59;
const PASSAGE_X0 = 21;
const PASSAGE_X1 = 27;
const STAIRS_X = 9.5;
const STAIRS: Stairs = {
  from: { x: STAIRS_X, z: SLOPE_BOTTOM_Z },
  to: { x: STAIRS_X, z: SLOPE_TOP_Z },
  topY: 2.4,
};
const STATUE = { x: 24, z: 50 };
const SOUTH = 0;
const NORTH = Math.PI;
const EAST = Math.PI / 2;
const WEST = -Math.PI / 2;

const prop = (kind: Dong101PropKind, x: number, z: number, rotY = SOUTH): MapProp => ({
  kind,
  at: { x, z },
  rotY,
});

// 통로 양옆 회양목 화단(4×2 덩어리로 빈틈없이 깔고 몇 개는 분홍 꽃 화단)
const PINK_BEDS = new Set(['11,41', '19,39', '29,39', '37,41']);
const passageBeds: MapProp[] = [3, 7, 11, 15, 19, 29, 33, 37, 41, 45].flatMap((x) =>
  [39, 41, 43].map((z) => prop(PINK_BEDS.has(`${x},${z}`) ? 'flowerbed_pink' : 'hedge', x, z)),
);

// 석상 남쪽 반원으로 늘어선 기둥 8개(정남쪽은 비워 지나다닐 수 있게)
const pillars: MapProp[] = [0, 26, 52, 78, 102, 128, 154, 180].map((deg) => {
  const rad = (deg * Math.PI) / 180;
  return prop(
    'pillar',
    Math.floor(STATUE.x + 6 * Math.cos(rad)) + 0.5,
    Math.floor(STATUE.z + 6 * Math.sin(rad)) + 0.5,
  );
});

const props: MapProp[] = [
  // 남쪽(도로)과 도로 옆 동서 끝은 울타리 없이 열린 모습(격자 가장자리라 막힘)
  ...borderFences(SIZE, (at) => at.z > ROAD_Z - 1),
  prop('apt_101', 24, -10, SOUTH),
  // 윗단
  prop('pavilion', 9, 6.5),
  prop('sandbox', 34, 6),
  prop('exercise_walker', 43.5, 3.5, WEST),
  prop('exercise_twister', 43.5, 6.5, WEST),
  prop('exercise_pullup', 43.5, 9.5, WEST),
  prop('bench', 17, 9.5),
  prop('tree', 2.5, 2.5),
  prop('tree', 19.5, 3.5),
  prop('tree', 23.5, 9.5),
  prop('lamp', 24.5, 4.5),
  // 비탈과 계단(계단은 왼쪽으로 치우쳐 그네 뒤)
  prop('stairs', STAIRS_X, (SLOPE_TOP_Z + SLOPE_BOTTOM_Z) / 2),
  ...[
    [2.5, 13.5],
    [5.5, 16.5],
    [13.5, 14.5],
    [17.5, 16.5],
    [21.5, 13.5],
    [26.5, 15.5],
    [31.5, 13.5],
    [35.5, 16.5],
    [40.5, 14.5],
    [44.5, 16.5],
  ].map(([x = 0, z = 0]) => prop('pine', x, z)),
  // 놀이터: 왼쪽 위 그네, 오른쪽 위 시소, 왼쪽 아래 스프링말, 오른쪽 아래 놀이탑
  prop('swing', 9, 23),
  prop('seesaw', 37, 23.5),
  prop('spring_rider', 6.5, 32.5),
  prop('spring_rider', 9.5, 33.5),
  prop('spring_rider', 12.5, 32.5),
  prop('slide_tower', 37, 32),
  prop('bench', 16, 36.5, NORTH),
  prop('bench', 32, 36.5, NORTH),
  prop('lamp', 19.5, 20.5),
  prop('lamp', 44.5, 26.5),
  prop('tree', 2.5, 27.5),
  prop('tree', 45.5, 20.5),
  // 통로
  ...passageBeds,
  prop('tree', 7.5, 41.5),
  prop('tree', 15.5, 39.5),
  prop('tree', 33.5, 42.5),
  prop('tree', 41.5, 39.5),
  prop('bench', 21.5, 41, EAST),
  prop('bench', 26.5, 41, WEST),
  // 마을 로비
  prop('statue', STATUE.x, STATUE.z),
  ...pillars,
  prop('monument', 8.5, 47.5),
  prop('hedge', 5, 51),
  prop('hedge', 13, 51),
  prop('flowerbed_pink', 9, 54),
  prop('tree', 5.5, 54.5),
  prop('tree', 14.5, 47.5),
  prop('bench', 3.5, 47, EAST),
  prop('bench', 16, 55.5, NORTH),
  prop('lamp', 19.5, 45.5),
  prop('lamp', 28.5, 45.5),
  // 로비 동쪽 주차장
  prop('parking_car', 36, 48.5),
  prop('parking_car', 39, 48.5),
  prop('parking_car', 45, 48.5),
  prop('parking_car', 39, 54.5, NORTH),
  prop('parking_car', 42, 54.5, NORTH),
  // 연석 위 파란 꽃 화분(한 칸씩 띄움)
  ...[2.5, 4.5, 6.5, 8.5, 10.5, 12.5, 14.5, 16.5, 18.5, 29.5, 31.5, 33.5].map((x) =>
    prop('planter_blue', x, CURB_Z + 0.5),
  ),
  prop('sign_parkseung', 1.5, 58.5, EAST),
];

export const DONG101_MAP: MapDef = {
  id: 'dong101',
  ...SIZE,
  // 윗단과 놀이터 사이 비탈(옹벽)은 계단 칸만 빼고 막힘
  blocked: buildBlocked(SIZE, props, [
    { min: { x: 0, z: SLOPE_TOP_Z }, max: { x: STAIRS_X - 1.5, z: SLOPE_BOTTOM_Z } },
    { min: { x: STAIRS_X + 1.5, z: SLOPE_TOP_Z }, max: { x: SIZE.widthCells, z: SLOPE_BOTTOM_Z } },
  ]),
  heightAt: { stairs: STAIRS },
  spawn: { x: 24.5, z: 58.5 },
  minigameEntrances: [],
  catSpots: {
    pavilion: { x: 9.5, z: 6.5 },
    sandbox: { x: 34.5, z: 6.5 },
    stairsTop: { x: 9.5, z: 10.5 },
    playground: { x: 24.5, z: 27.5 },
    swing: { x: 9.5, z: 20.5 },
    slideTower: { x: 31.5, z: 32.5 },
    lobby: { x: 24.5, z: 53.5 },
  },
  hideSpots: [
    { x: 9.5, z: 2.5 }, // 정자 뒤
    { x: 45.5, z: 10.5 }, // 운동기구 뒤
    { x: 4.5, z: 35.5 }, // 스프링말 뒤 구석
    { x: 42.5, z: 33.5 }, // 놀이탑 옆
    { x: 8.5, z: 46.5 }, // 표지석 뒤
    { x: 42.5, z: 48.5 }, // 주차된 차 사이
  ],
  decorationSlots: [],
  groundBugeoSpots: [
    { x: 30.5, z: 5.5 },
    { x: 16.5, z: 20.5 },
    { x: 44.5, z: 25.5 },
    { x: 24.5, z: 41.5 },
    { x: 12.5, z: 46.5 },
    { x: 40.5, z: 58.5 },
  ],
  props,
  portals: [{ to: 'parkseung', at: { x: 3.5, z: 60.5 } }],
  surfaces: [
    { kind: 'grass', min: { x: 0, z: 0 }, max: { x: 48, z: 64 } },
    { kind: 'dirt', min: { x: 0, z: 0 }, max: { x: 48, z: SLOPE_TOP_Z } },
    { kind: 'slope', min: { x: 0, z: SLOPE_TOP_Z }, max: { x: 48, z: SLOPE_BOTTOM_Z } },
    { kind: 'sand', min: { x: 0, z: SLOPE_BOTTOM_Z }, max: { x: 48, z: PLAYGROUND_END_Z } },
    {
      kind: 'paving',
      min: { x: PASSAGE_X0, z: PLAYGROUND_END_Z },
      max: { x: PASSAGE_X1, z: LOBBY_Z },
    },
    { kind: 'paving', min: { x: 0, z: LOBBY_Z }, max: { x: 48, z: CURB_Z } },
    { kind: 'parking', min: { x: 34, z: 45 }, max: { x: 48, z: CURB_Z } },
    { kind: 'sidewalk', min: { x: 0, z: CURB_Z }, max: { x: 48, z: ROAD_Z } },
    { kind: 'road', min: { x: 0, z: ROAD_Z }, max: { x: 48, z: 64 } },
  ],
};
