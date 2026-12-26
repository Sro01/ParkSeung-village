import type { Rect } from './grid';
import { borderFences, buildBlocked } from './grid';
import type { MapDef, MapProp, PropKind, Vec2 } from './types';

const SIZE = { widthCells: 76, depthCells: 62, cellSize: 1 };
const E = Math.PI / 2;
const S = 0;
const W = -Math.PI / 2;
const N = Math.PI;

const at = (kind: PropKind, x: number, z: number, rotY = S): MapProp => ({
  kind,
  at: { x, z },
  rotY,
});
const all = (kind: PropKind, spots: readonly (readonly [number, number])[]): MapProp[] =>
  spots.map(([x, z]) => at(kind, x, z));

/** 트리·전구 아치·스폰·포털 아치가 서는 한 줄 */
const AXIS = 38;
const TREE: Vec2 = { x: AXIS, z: 22 };
const SPAWN: Vec2 = { x: AXIS, z: 44.5 };
const GATE: Vec2 = { x: AXIS, z: 57.5 };
const FIRE: Vec2 = { x: 28, z: 36 };
const POND: Vec2 = { x: 60, z: 47 };

/** 울타리 밖 침엽수 숲. 남쪽 줄은 북쪽을 보는 기본 카메라가 나무 속에 들어가지 않게 멀리 둔다 */
function forest(): MapProp[] {
  const { widthCells: w, depthCells: d } = SIZE;
  const spots: Vec2[] = [];
  // [줄의 자리, 엇갈리게 미는 거리]
  for (const [z, shift] of [
    [-2.5, 0],
    [-7, 2],
    [d + 9, 0],
    [d + 13.5, 2],
  ] as const)
    for (let x = -4; x <= w + 4; x += 4) spots.push({ x: x + shift, z });
  for (const [x, shift] of [
    [-2.5, 0],
    [-7, 2],
    [w + 2.5, 0],
    [w + 7, 2],
  ] as const)
    for (let z = 2; z < d; z += 4) spots.push({ x, z: z + shift });
  // 줄이 티 나지 않게 자리마다 정해진 만큼 흩뜨린다
  return spots.map(({ x, z }, i) => {
    const big = i % 5 < 3;
    return at(
      big ? 'snow_pine_l' : 'snow_pine_m',
      x + Math.sin(i * 12.9) * 0.7,
      z + Math.sin(i * 7.3) * 0.5,
      (i % 4) * E,
    );
  });
}

const props: MapProp[] = [
  ...borderFences(SIZE),
  ...forest(),

  // 트리 광장
  at('xmas_tree', TREE.x, TREE.z),
  at('light_canopy', TREE.x, TREE.z + 5, S),
  at('light_canopy', TREE.x + 5, TREE.z, E),
  at('light_canopy', TREE.x, TREE.z - 5, N),
  at('light_canopy', TREE.x - 5, TREE.z, W),
  ...all('gift_pile', [
    [32, 18.5],
    [44, 25.5],
  ]),
  ...all('light_gift', [
    [33.5, 27.5],
    [42.5, 27.5],
    [33.5, 16.5],
    [42.5, 16.5],
  ]),
  at('santa_sled', 26.5, 27, E),
  at('light_deer', 32, 31.5, E),
  at('light_deer', 44, 31.5, W),
  at('light_star', AXIS, 8.5),

  // 빛의 길: 광장 → 전구 아치 → 스폰 → 포털 아치
  at('light_arch', AXIS, 39),
  // 앞면이 스폰을 본다
  at('xmas_arch', GATE.x, GATE.z, N),
  ...all('candy_cane', [
    [35.5, 34.5],
    [40.5, 34.5],
    [35.5, 53.5],
    [40.5, 53.5],
    [35.5, 55.5],
    [40.5, 55.5],
  ]),
  at('light_string', 33.5, 37, E),
  at('light_string', 42.5, 37, E),
  at('light_string', 33.5, 52, E),
  at('light_string', 42.5, 52, E),
  at('light_string', AXIS, 10.5),
  ...all('lamp', [
    [32.5, 47.5],
    [43.5, 47.5], // 길
    [23.5, 21.5],
    [49.5, 16.5],
    [49.5, 23.5], // 광장 양옆
    [16.5, 27.5],
    [15.5, 41.5],
    [24.5, 43.5], // 핫초코·오두막·모닥불
    [18.5, 46.5], // 순록 우리
    [48.5, 45.5],
    [61.5, 34.5],
    [71.5, 47.5], // 연못
  ]),
  at('light_string', 25, 45.5),
  at('light_string', 48, 39.5),
  at('light_string', 57, 37.5),
  at('light_string', 69, 37.5),
  at('light_string', 13, 46.5),

  // 오두막
  at('cabin', 30, 6),
  at('cabin', 46, 6),
  at('cabin', 9.5, 37, E),

  // 모닥불과 핫초코
  at('campfire', FIRE.x, FIRE.z),
  at('log_seat', FIRE.x, FIRE.z - 2.5, S),
  at('log_seat', FIRE.x, FIRE.z + 2.5, N),
  at('log_seat', FIRE.x - 2.5, FIRE.z, E),
  at('log_seat', FIRE.x + 2.5, FIRE.z, W),
  at('stump_seat', FIRE.x - 1.8, FIRE.z - 2.4, S),
  at('stump_seat', FIRE.x + 1.8, FIRE.z + 2.4, N),
  at('cocoa_stand', 20, 31),
  at('firewood', 9, 32),
  at('firewood', 18.5, 41, W),

  // 눈싸움터: z = 19.5를 가운데 두고 남북이 마주 본다
  at('light_arch', 53.5, 20, E),
  at('fort_flag_red', 63.5, 8.5),
  at('snow_wall_high', 63.5, 12.5),
  at('snow_wall_low', 59.5, 11.5),
  at('snow_wall_low', 67.5, 11.5),
  at('snow_wall_low', 56.5, 9.5, E),
  at('snow_wall_low', 70.5, 9.5, E),
  at('snow_wall_low', 59.5, 16.5),
  at('snow_wall_high', 68.5, 16.5),
  at('snow_wall_high', 63.5, 19.5, E),
  at('snow_wall_high', 58.5, 22.5),
  at('snow_wall_low', 67.5, 22.5),
  at('fort_flag_green', 63.5, 30.5),
  at('snow_wall_high', 63.5, 26.5),
  at('snow_wall_low', 59.5, 27.5),
  at('snow_wall_low', 67.5, 27.5),
  at('snow_wall_low', 56.5, 29.5, E),
  at('snow_wall_low', 70.5, 29.5, E),

  // 눈사람 마당
  at('light_string', 8, 2.5),
  at('light_string', 15, 2.5),
  at('light_string', 2.5, 14, E),
  at('light_string', 21.5, 10, E),
  at('light_arch', 21.5, 18, E),
  at('pond_lights', 12.5, 14),
  at('snowman_dad', 9.5, 4.5),
  at('snowman_mom', 12.5, 4.5),
  at('snowman_kid', 11, 5.5),
  at('dress_up_cart', 17, 5.5),
  ...all('snow_drift', [
    [8, 23.5],
    [4, 20.5],
    [18, 23.5],
  ]),

  // 순록 우리
  ...all('fence', [
    [8, 48.5],
    [10, 48.5],
    [15, 48.5],
    [17, 48.5],
  ]),
  at('fence', 18.5, 50, E),
  at('fence', 18.5, 52, E),
  at('fence', 18.5, 54, E),
  at('fence', 18.5, 56, E),
  at('fence', 18.5, 58, E),
  at('reindeer', 9.5, 52),
  at('reindeer', 15, 53.5, W),
  at('reindeer', 10.5, 57, N),

  // 언 연못. 미끄러지다 걸리지 않게 얼음 위에는 아무것도 두지 않는다
  at('pond_lights_l', POND.x, POND.z),
  at('light_snowflake', 66, 57.5),
  ...all('snow_drift', [
    [48, 38.5],
    [69, 39.5],
    [51, 54.5],
    [69, 54.5],
  ]),
  at('bench', 60, 56.5, N),
  at('bench', 48.5, 48, E),

  // 울타리 안 침엽수
  ...all('snow_pine_l', [
    [23.5, 4],
    [38, 4],
    [52.5, 4],
    [4, 28.5],
    [4, 43.5],
    [72.5, 34.5],
    [22.5, 58],
  ]),
  ...all('snow_pine_lit', [
    [9, 27],
    [25.5, 12.5],
    [51, 11],
    [50, 30.5],
    [23, 52.5],
    [47, 53],
    [72.5, 58],
    [21.5, 24.5],
    [33, 59.5],
    [43, 59.5],
  ]),
  ...all('snow_pine_s', [
    [3.5, 32.5],
    [19.5, 5.5],
    [5.5, 5.5],
    [4.5, 24.5],
    [47.5, 26.5],
    [54.5, 34.5],
    [3.5, 50.5],
    [29.5, 53.5],
    [73.5, 20.5],
  ]),
  ...all('snow_drift', [
    [27, 49.5],
    [47.5, 58.5],
  ]),
];

/** 지나다닐 수 있는 소품에서 따로 막는 기둥 자리(소품 로컬 좌표) */
const POSTS: Partial<Record<PropKind, readonly Vec2[]>> = {
  xmas_arch: [-2.5, 2.5].map((x) => ({ x, z: 0 })),
  light_arch: [-2.5, 2.5].map((x) => ({ x, z: 0 })),
  light_string: [-3.5, 3.5].map((x) => ({ x, z: 0 })),
  // 원점은 트리에서 5m, 기둥은 트리에서 8.7m
  light_canopy: [-15, 15, 45].map((deg) => {
    const a = (deg * Math.PI) / 180;
    return { x: 8.7 * Math.sin(a), z: 8.7 * Math.cos(a) - 5 };
  }),
};
const walls: Rect[] = props.flatMap((p) =>
  (POSTS[p.kind] ?? []).map((o) => {
    const x = p.at.x + Math.cos(p.rotY) * o.x + Math.sin(p.rotY) * o.z;
    const z = p.at.z - Math.sin(p.rotY) * o.x + Math.cos(p.rotY) * o.z;
    return { min: { x: x - 0.1, z: z - 0.1 }, max: { x: x + 0.1, z: z + 0.1 } };
  }),
);

const path = (x0: number, z0: number, x1: number, z1: number) =>
  ({ kind: 'snowPath', min: { x: x0, z: z0 }, max: { x: x1, z: z1 } }) as const;
const ice = (w: number, d: number) =>
  ({
    kind: 'ice',
    min: { x: POND.x - w / 2, z: POND.z - d / 2 },
    max: { x: POND.x + w / 2, z: POND.z + d / 2 },
  }) as const;

/** 크리스마스 마을(이벤트 맵). 스폰에서 북쪽을 보면 전구 아치 너머로 트리, 왼쪽에 모닥불이 보이고 뒤에는 박승마을로 가는 아치가 있다 */
export const XMAS_MAP: MapDef = {
  id: 'xmas',
  ...SIZE,
  blocked: buildBlocked(SIZE, props, walls),
  heightAt: 'flat',
  spawn: SPAWN,
  minigameEntrances: [],
  catSpots: {
    plaza: { x: 38.5, z: 29.5 },
    campfire: { x: 31.5, z: 33.5 },
    cocoa: { x: 23.5, z: 32.5 },
    cabin: { x: 30.5, z: 11 },
    cabinWest: { x: 13.5, z: 37.5 },
    sled: { x: 26.5, z: 29.5 },
    snowYard: { x: 18.5, z: 21.5 },
    arena: { x: 61.5, z: 19.5 },
    pond: { x: 47.5, z: 43.5 },
    reindeer: { x: 12.5, z: 50.5 },
  },
  hideSpots: [],
  decorationSlots: [],
  statue: null,
  props,
  portals: [{ to: 'parkseung', at: GATE, rotY: Math.PI }],
  houses: [],
  snow: { warm: [{ at: FIRE, radius: 4 }] },
  treats: { fire: FIRE, cocoa: { x: 20, z: 33.2 } },
  surfaces: [
    { kind: 'snow', min: { x: 0, z: 0 }, max: { x: SIZE.widthCells, z: SIZE.depthCells } },
    path(36, 30, 40, 60), // 입구 길
    path(30, 13, 46, 31), // 트리 광장
    path(29, 9, 31, 14),
    path(45, 9, 47, 14),
    path(20, 16, 30, 20), // 광장 → 눈사람 마당
    path(5, 7, 20, 21), // 눈사람 마당
    path(12, 21, 15, 34), // 눈사람 마당 → 핫초코
    path(15, 32, 32, 42), // 모닥불
    path(12, 35, 15, 39), // 서쪽 오두막 앞
    path(30, 41, 36, 44), // 입구 길 → 모닥불
    path(11, 39, 14, 49), // 오두막 → 순록 우리
    path(7, 49, 18, 60), // 순록 우리
    path(46, 18, 56, 22), // 광장 → 눈싸움터
    path(56, 7, 71, 32), // 눈싸움터
    path(62, 32, 65, 40), // 눈싸움터 → 연못
    path(40, 42, 52, 45), // 입구 길 → 연못
    ice(15, 10.5),
    ice(9, 13.5),
    ice(18, 4.5),
  ],
};
