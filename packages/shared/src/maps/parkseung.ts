import { borderFences, buildBlocked } from './grid';
import { PROP_FOOTPRINTS } from './types';
import type { HouseDef, MapDef, MapProp, ParkseungPropKind } from './types';

// 서쪽 입구 아치 → 동서로 곧은 메인 도로(가운데 z=20 노란 중앙선) → 동쪽 광장(전광판)
const SIZE = { widthCells: 100, depthCells: 40, cellSize: 1 };
const ROAD_END_X = 78;
const NORTH_HOUSE_Z = 7.5;
const SOUTH_HOUSE_Z = 32.5;
const HOUSE_XS = [14.5, 25.5, 36.5, 47.5, 58.5, 69.5];
const SOUTH = 0;
const NORTH = Math.PI;
const EAST = Math.PI / 2;
const WEST = -Math.PI / 2;
// 광장 북쪽. 광장(남쪽)을 본다
const STATUE = { x: 83.5, z: 14.5 };

const prop = (kind: ParkseungPropKind, x: number, z: number, rotY = SOUTH): MapProp => ({
  kind,
  at: { x, z },
  rotY,
});

const NORTH_HOUSES: ParkseungPropKind[] = [
  'house_a',
  'house_b',
  'house_c',
  'house_b',
  'house_a',
  'house_c',
];
const SOUTH_HOUSES: ParkseungPropKind[] = [
  'house_b',
  'house_c',
  'house_a',
  'house_c',
  'house_b',
  'house_a',
];

// 순서가 곧 DB에 저장되는 집 번호라, 순서를 바꾸면 이미 분양한 집의 주인이 뒤바뀐다
const HOUSE_PROPS: readonly MapProp[] = [
  // 북쪽 줄은 남쪽(도로)을, 남쪽 줄은 북쪽(도로)을 본다
  ...HOUSE_XS.map((x, i) => prop(NORTH_HOUSES[i] ?? 'house_a', x, NORTH_HOUSE_Z, SOUTH)),
  ...HOUSE_XS.map((x, i) => prop(SOUTH_HOUSES[i] ?? 'house_a', x, SOUTH_HOUSE_Z, NORTH)),
];

// 문 앞은 집 앞면에서 1m, 문패는 문 위 차양과 처마 사이의 벽에 붙는다(벽은 처마 끝에서 0.3m 안쪽)
const DOOR_GAP = 1;
const SIGN_GAP = -0.22;
const SIGN_Y = 3.05;

function houseOf({ kind, at, rotY }: MapProp): HouseDef {
  const front = (gap: number) => {
    const d = PROP_FOOTPRINTS[kind].d / 2 + gap;
    return { x: at.x + Math.sin(rotY) * d, z: at.z + Math.cos(rotY) * d };
  };
  return { door: front(DOOR_GAP), sign: { ...front(SIGN_GAP), y: SIGN_Y }, rotY };
}

const props: MapProp[] = [
  // 도로 입구(서쪽 z 16~24)는 울타리 없이 열어 두되 격자 가장자리라 막혀 있다
  ...borderFences(SIZE, (at) => at.x < 1 && at.z > 16 && at.z < 24),
  prop('gate_arch', 5.5, 20, WEST),
  ...HOUSE_PROPS,
  // 인도에 붙은 한 줄: 문 양옆에 나무, 집 사이마다 화단이나 벤치. 문 정면은 비우고 서로 겹치지 않게 둔다
  ...HOUSE_XS.flatMap((x) =>
    [x - 2.5, x + 2.5].flatMap((tx) => [prop('tree', tx, 14.5), prop('tree', tx, 25.5)]),
  ),
  ...[9, 20, 31, 53, 64, 75].map((x) => prop('flowerbed', x, 14.5)),
  ...[9, 20, 31, 42, 53, 75].map((x) => prop('flowerbed', x, 25.5)),
  prop('bench', 42, 14.5, SOUTH),
  prop('bench', 64, 25.5, NORTH),
  // 가로등은 차도 쪽 인도 끝에, 집마다 서쪽 나무와 나란히
  ...HOUSE_XS.flatMap((x) => [prop('lamp', x - 2.5, 16.5), prop('lamp', x - 2.5, 23.5)]),
  // 미니게임 입구(통과형 아치): 광장 남동쪽에 나란히. minigameEntrances와 같은 순서·좌표
  prop('minigame_gate', 85, 33.5, NORTH),
  prop('minigame_gate', 90, 33.5, NORTH),
  prop('minigame_gate', 95, 33.5, NORTH),
  // 광장: 도로 끝에서 정면으로 보이는 전광판, 그 앞 분홍 벤치, 북쪽에 북어 간판
  prop('billboard', 93.5, 20, WEST),
  prop('bench', 90.5, 17, WEST),
  prop('bench', 90.5, 23, WEST),
  prop('sign_bugeo', 87.5, 11.5, WEST),
  prop('seungjil_statue', STATUE.x, STATUE.z),
  prop('flowerbed', 81.5, 5.5),
  prop('flowerbed', 76.5, 34.5),
  prop('flowerbed', 96.5, 13.5, EAST),
  prop('tree', 79.5, 9.5),
  prop('tree', 79.5, 30.5),
  prop('tree', 97.5, 27.5),
  prop('lamp', 80.5, 15.5),
  prop('lamp', 80.5, 24.5),
  prop('lamp', 96.5, 6.5),
  // 101동 입구(서쪽 아치 바깥 도로 끝) 옆 인도에서 마을 쪽을 본다
  prop('sign_dong101', 2.5, 24, EAST),
];

export const PARKSEUNG_MAP: MapDef = {
  id: 'parkseung',
  ...SIZE,
  // 아치 양 끝 기둥(통과형 아치라 발자국 대신 따로 막음)
  blocked: buildBlocked(SIZE, props, [
    { min: { x: 5, z: 13 }, max: { x: 6, z: 14 } },
    { min: { x: 5, z: 26 }, max: { x: 6, z: 27 } },
  ]),
  heightAt: 'flat',
  spawn: { x: 9.5, z: 21.5 },
  minigameEntrances: [
    { minigame: 'flee366', at: { x: 85, z: 33.5 } },
    { minigame: 'findSeungjil', at: { x: 90, z: 33.5 } },
    { minigame: 'patChallenge', at: { x: 95, z: 33.5 } },
  ],
  catSpots: {
    gate: { x: 9.5, z: 18.5 },
    streetMid: { x: 47.5, z: 21.5 },
    benchNorth: { x: 42.5, z: 15.5 },
    plaza: { x: 86.5, z: 20.5 },
    billboard: { x: 91.5, z: 20.5 },
    signBugeo: { x: 86.5, z: 11.5 },
    flowerbed: { x: 83.5, z: 6.5 },
    westSidewalk: { x: 20.5, z: 16.5 },
    northAlley: { x: 31, z: 12 },
    southBench: { x: 64.5, z: 24.5 },
  },
  // 찾기 시작점(FIND_START)에서 곧장 17m 안은 비운다(서버 2초 하한). 서로 8m 이상, 입구 4m·포털 2m 밖
  hideSpots: [
    { x: 3.5, z: 12.5 }, // 입구 아치 기둥 바깥
    { x: 9.5, z: 4.5 }, // 서쪽 끝 집 뒤 모퉁이
    { x: 25.5, z: 2.5 }, // 북쪽 두 번째 집 뒤
    { x: 31, z: 9 }, // 북쪽 두·세 번째 집 사이 골목
    { x: 42, z: 8 }, // 북쪽 세·네 번째 집 사이 골목
    { x: 53.5, z: 5.5 }, // 북쪽 네·다섯 번째 집 사이 골목
    { x: 64, z: 8.5 }, // 북쪽 다섯·여섯 번째 집 사이 골목
    { x: 74.5, z: 2.5 }, // 북쪽 마지막 집 뒤 모퉁이
    { x: 80, z: 12 }, // 광장 어귀 나무 곁
    { x: 83, z: 2.5 }, // 광장 북서 화단 뒤
    { x: 88.5, z: 9.5 }, // 북어 간판 뒤
    { x: 95.5, z: 20.5 }, // 전광판 뒤
    { x: 89, z: 27 }, // 광장 남쪽 벤치 곁
    { x: 98.5, z: 29.5 }, // 동쪽 끝 나무 뒤
    { x: 76.5, z: 36.5 }, // 광장 남서쪽 화단 뒤
    { x: 73.5, z: 27.5 }, // 남쪽 마지막 집 옆 화단 뒤
    { x: 64, z: 31 }, // 남쪽 다섯·여섯 번째 집 사이 골목
    { x: 53, z: 31 }, // 남쪽 네·다섯 번째 집 사이 골목
    { x: 58.5, z: 37.5 }, // 남쪽 다섯 번째 집 뒤
    { x: 42, z: 31.5 }, // 남쪽 세·네 번째 집 사이 골목
    { x: 36.5, z: 37.5 }, // 남쪽 세 번째 집 뒤
    { x: 12.5, z: 37.5 }, // 남쪽 첫 집 뒤
  ],
  // 인덱스 = VILLAGE_DECORATIONS slot
  decorationSlots: [
    { x: 8.5, z: 12.5 }, // 0 화단: 입구 옆
    { x: 45, z: 16.5 }, // 1 가로등 점등: 도로 가운데 가로등
    { x: 60, z: 20 }, // 2 현수막: 도로 위를 가로지름
    { x: 80.5, z: 6.5 }, // 3 깃발: 광장 북서 모퉁이
    { x: 86.5, z: 24.5 }, // 4 꽃가루: 광장 가운데
    { x: 93.5, z: 20 }, // 5 전광판 사진 교체: 전광판 자리
    { x: 93.5, z: 26.5 }, // 6 풍선 다발: 광장 남동쪽(전광판 뒤 남쪽, 입구 진입로 밖)
    { x: 30, z: 20 }, // 7 꼬마전구 줄: 도로 위
    { x: 89.5, z: 28.5 }, // 8 북어 조형물: 광장 남동
    { x: 93.5, z: 11.5 }, // 9 캣타워: 광장 북동쪽
  ],
  statue: STATUE,
  props,
  portals: [
    { to: 'dong101', at: { x: 1.5, z: 20 }, rotY: EAST },
    { to: 'xmas', at: { x: 83, z: 27.5 }, rotY: NORTH, event: true },
  ],
  // 미니게임 아치 셋과 한 줄, 5m 간격
  cloneGate: { at: { x: 80, z: 33.5 }, rotY: NORTH },
  houses: HOUSE_PROPS.map(houseOf),
  surfaces: [
    { kind: 'grass', min: { x: 0, z: 0 }, max: { x: 100, z: 40 } },
    { kind: 'sidewalk', min: { x: 0, z: 15 }, max: { x: ROAD_END_X, z: 25 } },
    { kind: 'road', min: { x: 0, z: 17 }, max: { x: ROAD_END_X, z: 23 } },
    { kind: 'plaza', min: { x: ROAD_END_X, z: 4 }, max: { x: 99, z: 36 } },
  ],
};
