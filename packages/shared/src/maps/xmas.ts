import type { Rect } from './grid';
import { borderFences, buildBlocked } from './grid';
import type { MapDef, MapProp, PropKind, Vec2 } from './types';

const SIZE = { widthCells: 60, depthCells: 48, cellSize: 1 };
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

const FIRE: Vec2 = { x: 20, z: 32 };
const GATE: Vec2 = { x: 37, z: 36.5 };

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

const STRINGS: readonly MapProp[] = [
  at('light_string', 25.5, 33, E),
  at('light_string', 34.5, 30, E),
  at('light_string', 30, 9.5),
  at('light_string', 40.5, 11, E),
  at('light_string', 40.5, 24, E),
  at('light_string', 48, 32.5),
];

const props: MapProp[] = [
  ...borderFences(SIZE),
  ...forest(),

  // 트리 광장
  at('xmas_tree', 30, 20),
  ...all('gift_pile', [
    [25, 16.5],
    [35, 23.5],
  ]),
  at('santa_sled', 23, 25, E),
  ...all('lamp', [
    [24.5, 13.5],
    [35.5, 13.5],
    [26.5, 28.5],
    [33.5, 25.5],
    [17.5, 38.5],
    [42.5, 34.5],
  ]),
  ...all('candy_cane', [
    [27.5, 37.5],
    [32.5, 37.5],
    [27.5, 34.5],
    [32.5, 34.5],
    [27.5, 31.5],
    [32.5, 31.5],
  ]),
  ...STRINGS,

  // 입구 아치(포털)
  at('xmas_arch', GATE.x, GATE.z),
  at('sign_parkseung', 41.5, 37.5),

  // 오두막
  at('cabin_red', 25, 5.5),
  at('cabin_green', 35, 5.5),
  at('cabin_red', 8.5, 33, E),

  // 모닥불과 핫초코
  at('campfire', FIRE.x, FIRE.z),
  at('log_seat', FIRE.x, FIRE.z - 2.5, S),
  at('log_seat', FIRE.x, FIRE.z + 2.5, N),
  at('log_seat', FIRE.x - 2.5, FIRE.z, E),
  at('log_seat', FIRE.x + 2.5, FIRE.z, W),
  at('stump_seat', FIRE.x - 1.5, FIRE.z - 2.5, S),
  at('stump_seat', FIRE.x + 1.5, FIRE.z + 2.5, N),
  at('cocoa_stand', 14, 27),

  // 눈싸움터: z = 17.5를 가운데 두고 남북이 마주 본다
  at('fort_flag_red', 49.5, 6.5),
  at('snow_wall_high', 49.5, 10.5),
  at('snow_wall_low', 45.5, 9.5),
  at('snow_wall_low', 53.5, 9.5),
  at('snow_wall_low', 42.5, 7.5, E),
  at('snow_wall_low', 56.5, 7.5, E),
  at('snow_wall_low', 45.5, 14.5),
  at('snow_wall_high', 54.5, 14.5),
  at('snow_wall_high', 49.5, 17.5, E),
  at('snow_wall_high', 44.5, 20.5),
  at('snow_wall_low', 53.5, 20.5),
  at('fort_flag_green', 49.5, 28.5),
  at('snow_wall_high', 49.5, 24.5),
  at('snow_wall_low', 45.5, 25.5),
  at('snow_wall_low', 53.5, 25.5),
  at('snow_wall_low', 42.5, 27.5, E),
  at('snow_wall_low', 56.5, 27.5, E),

  // 눈사람 마당의 본보기와 언 연못
  at('sample_snowman', 20.5, 12.5),
  at('bench', 48, 44.5, N),
  at('bench', 42.5, 41, E),

  // 울타리 안 침엽수
  ...all('snow_pine_l', [
    [20.5, 3.5],
    [30.5, 3.5],
    [40.5, 3.5],
    [3.5, 24.5],
    [3.5, 40.5],
    [57.5, 33.5],
  ]),
  ...all('snow_pine_m', [
    [8, 24],
    [7, 44],
    [13, 42],
    [21, 45],
    [56, 45],
    [39, 45],
    [38, 32],
  ]),
  ...all('snow_pine_s', [
    [5.5, 26.5],
    [10.5, 38.5],
    [18.5, 43.5],
    [38.5, 13.5],
    [38.5, 19.5],
    [21.5, 20.5],
    [36.5, 43.5],
    [22.5, 41.5],
    [55.5, 31.5],
  ]),
];

/** 가운데로 지나다니는 소품의 양 끝 기둥 칸 */
const posts = (p: MapProp, half: number): Rect[] =>
  [-half, half].map((o) => {
    const x = p.at.x + Math.cos(p.rotY) * o;
    const z = p.at.z - Math.sin(p.rotY) * o;
    return { min: { x: x - 0.2, z: z - 0.2 }, max: { x: x + 0.2, z: z + 0.2 } };
  });
const walls = props.flatMap((p) => {
  if (p.kind === 'light_string') return posts(p, 3.5);
  return p.kind === 'xmas_arch' ? posts(p, 2.5) : [];
});

/** 크리스마스 마을(이벤트 맵). 스폰에서 북쪽을 보면 트리, 왼쪽에 모닥불, 오른쪽에 입구 아치가 보인다 */
export const XMAS_MAP: MapDef = {
  id: 'xmas',
  ...SIZE,
  blocked: buildBlocked(SIZE, props, walls),
  heightAt: 'flat',
  spawn: { x: 30, z: 40 },
  minigameEntrances: [],
  catSpots: {
    plaza: { x: 30.5, z: 26.5 },
    campfire: { x: 23.5, z: 29.5 },
    cocoa: { x: 18.5, z: 27.5 },
    cabin: { x: 25.5, z: 10.5 },
    cabinWest: { x: 12.5, z: 33.5 },
    sled: { x: 22.5, z: 27.5 },
    snowYard: { x: 15.5, z: 21.5 },
    arena: { x: 47.5, z: 17.5 },
    pond: { x: 45.5, z: 33.5 },
  },
  hideSpots: [],
  decorationSlots: [],
  statue: null,
  props,
  portals: [{ to: 'parkseung', at: GATE }],
  houses: [],
  snow: { warm: [{ at: FIRE, radius: 4 }] },
  treats: { fire: FIRE, cocoa: { x: 14, z: 29.2 } },
  surfaces: [
    { kind: 'snow', min: { x: 0, z: 0 }, max: { x: 60, z: 48 } },
    { kind: 'snowPath', min: { x: 28, z: 27 }, max: { x: 32, z: 43 } },
    { kind: 'snowPath', min: { x: 23, z: 12 }, max: { x: 37, z: 28 } },
    { kind: 'snowPath', min: { x: 24, z: 8 }, max: { x: 26, z: 12 } },
    { kind: 'snowPath', min: { x: 34, z: 8 }, max: { x: 36, z: 12 } },
    { kind: 'snowPath', min: { x: 15, z: 28 }, max: { x: 25, z: 37 } },
    { kind: 'snowPath', min: { x: 11, z: 28 }, max: { x: 15, z: 34 } },
    { kind: 'snowPath', min: { x: 25, z: 29 }, max: { x: 28, z: 31 } },
    { kind: 'snowPath', min: { x: 32, z: 36 }, max: { x: 43, z: 39 } },
    { kind: 'snowPath', min: { x: 37, z: 16 }, max: { x: 42, z: 19 } },
    { kind: 'snowPath', min: { x: 42, z: 5 }, max: { x: 57, z: 30 } },
    { kind: 'ice', min: { x: 44, z: 35 }, max: { x: 54, z: 42 } },
    { kind: 'ice', min: { x: 46, z: 34 }, max: { x: 52, z: 43 } },
    { kind: 'ice', min: { x: 43, z: 37 }, max: { x: 55, z: 40 } },
  ],
};
