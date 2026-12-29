import { MAPS, type CloneMapId, type MapId, type PropKind, type SurfaceKind } from '@psv/shared';
import { Color, Fog, SRGBColorSpace, type Scene } from 'three';

/** 점광원 하나(모닥불·가로등·창문). 맵 좌표(m) */
export interface Lamp {
  x: number;
  y: number;
  z: number;
  color: string;
  /** 빛이 닿는 거리(m) */
  radius: number;
  strength: number;
  /** 0이면 고정, 1이면 모닥불처럼 크게 일렁인다 */
  flicker?: number;
}

/** 셰이더가 한 번에 더하는 점광원 수. 네 등씩 묶어 계산하므로 4의 배수 */
export const MAX_LAMPS = 8;

/** 장면 하나의 빛·공기·색. 맵마다 데이터로 둔다 */
export interface Mood {
  /** 그림자를 드리우는 주 광원(해나 달). dir = 광원 쪽을 보는 방향 */
  sun: { dir: readonly [number, number, number]; color: string; power: number };
  /** 위를 보는 면이 받는 하늘빛 */
  sky: { color: string; power: number };
  /** 아래를 보는 면이 받는 땅 반사빛 */
  bounce: { color: string; power: number };
  /** 카메라 맞은편 위에서 오는 테두리 빛. 그늘에서도 남는다 */
  rim: { color: string; power: number };
  /** 카메라 쪽에서 오는 약한 빛. 광원을 등진 얼굴과 검은 털에도 형태가 남는다 */
  fill: { color: string; power: number };
  /** 주민에게만 더하는 약한 채움빛. 광원을 등져도 얼굴이 읽힌다 */
  people: { color: string; power: number };
  /** 그늘진 나뭇잎을 뚫고 비치는 햇빛(0~1) */
  leaf: number;
  /** 움직이는 것의 그림자를 그리는 폭(m). 가까이서 보는 장면일수록 좁혀 또렷하게 한다 */
  shadowSpan: number;
  /** 검은 씅질이 털에만 더하는 윤곽 밝기 */
  fur: { color: string; power: number };
  fog: { near: number; far: number };
  air: {
    zenith: string;
    horizon: string;
    /** 광원 쪽 지평선 색과 세기(0~1) */
    glow: string;
    glowPower: number;
    /** 구름 양(0~1)과 색 */
    clouds: number;
    cloudColor: string;
    /** 별 밝기(0~1) */
    stars: number;
    disc: string;
    /** 해·달의 각반지름(라디안). 0이면 그리지 않는다 */
    discSize: number;
  };
  /** 맵 바깥으로 이어지는 땅 */
  outside: { kind: SurfaceKind; color: string };
  /** 눈 반짝임(0~1) */
  sparkle: number;
  /** knee = 이 밝기부터 부드럽게 눌러 흰색으로 날아가지 않게 한다 */
  grade: { exposure: number; saturation: number; knee: number };
  /** 스스로 빛나는 면(_glow·_twinkle)의 밝기, 둘레 번짐 세기, 바닥에 굽는 빛의 세기 */
  glow: { power: number; halo: number; ground: number };
  /** 나뭇잎이 흔들리는 폭(m) */
  wind: number;
  lamps: readonly Lamp[];
}

const DAY: Mood = {
  // 남서쪽 하늘의 해: 남쪽 집·나무 그림자가 인도와 차도로 길게 눕고, 동쪽을 보는 첫 화면에서 옆빛이 된다
  sun: { dir: [-0.52, 0.62, 0.58], color: '#ffe9c8', power: 3.6 },
  sky: { color: '#bcd6ff', power: 2.05 },
  bounce: { color: '#c9bd98', power: 1.45 },
  rim: { color: '#d6e6ff', power: 0.55 },
  fill: { color: '#fff4e2', power: 0.5 },
  people: { color: '#fff1de', power: 0.4 },
  leaf: 0.22,
  shadowSpan: 20,
  fur: { color: '#7c9be0', power: 0.09 },
  fog: { near: 34, far: 165 },
  air: {
    zenith: '#3f9bf0',
    horizon: '#cdeaf8',
    glow: '#fff0cf',
    glowPower: 0.75,
    clouds: 0.55,
    cloudColor: '#ffffff',
    stars: 0,
    disc: '#fffbe6',
    discSize: 0.035,
  },
  outside: { kind: 'grass', color: '#6db04c' },
  sparkle: 0,
  grade: { exposure: 1, saturation: 1.1, knee: 0.7 },
  glow: { power: 1, halo: 0, ground: 0 },
  wind: 0.045,
  lamps: [],
};

/** 물체 하나를 앞에서 비추는 실내·미리보기 빛(그림자가 넓지 않은 작은 장면) */
const STUDIO: Mood = {
  ...DAY,
  shadowSpan: 4,
  sun: { dir: [0.45, 0.8, 0.5], color: '#fff1dc', power: 3 },
  sky: { color: '#dde6f2', power: 2.1 },
  bounce: { color: '#d0b795', power: 1.3 },
  rim: { color: '#c4dcff', power: 1.1 },
  fill: { color: '#fff4e6', power: 0.4 },
  fur: { color: '#7c9be0', power: 0.09 },
  air: { ...DAY.air, clouds: 0.4, glowPower: 0.3 },
  grade: { exposure: 1.16, saturation: 1.12, knee: 0.74 },
  wind: 0,
};

/** 마이룸. 벽과 바닥은 자기 재질이 밝기를 정하고 가구·주민·씅질이만 이 빛을 받는다 */
const ROOM: Mood = {
  ...STUDIO,
  shadowSpan: 12,
  sun: { dir: [0.42, 0.78, 0.5], color: '#fffaf2', power: 2.8 },
  sky: { color: '#eef1f5', power: 2.35 },
  bounce: { color: '#c3beb3', power: 1.5 },
  rim: { color: '#d9e6ff', power: 1.5 },
  fog: { near: 90, far: 260 },
  grade: { exposure: 1, saturation: 1, knee: 0.8 },
};

/** 방 불을 껐을 때. 어두워도 검은 씅질이의 윤곽이 남게 테두리 빛은 덜 낮춘다 */
export const ROOM_DARK: Mood = {
  ...ROOM,
  sun: { ...ROOM.sun, power: ROOM.sun.power * 0.16 },
  sky: { ...ROOM.sky, power: ROOM.sky.power * 0.34 },
  bounce: { ...ROOM.bounce, power: ROOM.bounce.power * 0.34 },
  rim: { ...ROOM.rim, power: ROOM.rim.power * 0.6 },
  fill: { ...ROOM.fill, power: 0.25 },
  people: { ...ROOM.people, power: 0.5 },
  fur: { ...ROOM.fur, power: 0.12 },
};

/** 소품에 달린 점광원. x·z는 소품 원점에서의 거리(앞면은 로컬 +Z) */
type PropLamp = Lamp & { kind: PropKind; rotY?: number };

/** 맵에 놓인 소품을 따라다니는 점광원들. rotY를 주면 그쪽을 보는 소품만 켠다 */
const propLamps = (map: MapId, lamps: readonly PropLamp[]): Lamp[] =>
  lamps.flatMap(({ kind, rotY, x, z, ...lamp }) =>
    MAPS[map].props
      .filter((p) => p.kind === kind && (rotY === undefined || p.rotY === rotY))
      .map((p) => ({
        ...lamp,
        x: p.at.x + Math.cos(p.rotY) * x + Math.sin(p.rotY) * z,
        z: p.at.z - Math.sin(p.rotY) * x + Math.cos(p.rotY) * z,
      })),
  );

const XMAS_LAMPS: readonly PropLamp[] = [
  { kind: 'campfire', x: 0, y: 1, z: 0, color: '#ff8a3c', radius: 9, strength: 9, flicker: 1 },
  {
    kind: 'xmas_tree',
    x: 0,
    y: 3.5,
    z: 4,
    color: '#ffc46b',
    radius: 10,
    strength: 7,
    flicker: 0.12,
  },
  { kind: 'cocoa_stand', x: 0, y: 2.4, z: 1.5, color: '#ffb35c', radius: 6, strength: 5 },
  // 광장을 보는 두 채만 켠다
  { kind: 'cabin', rotY: 0, x: 0, y: 1.8, z: 3.5, color: '#ffc070', radius: 6, strength: 5 },
  { kind: 'xmas_arch', x: 0, y: 3.2, z: 1, color: '#ffd08a', radius: 6, strength: 5 },
];

/** 달 밝은 밤의 눈 마을 */
const SNOW_NIGHT: Mood = {
  sun: { dir: [-0.66, 0.62, -0.36], color: '#a9c4ff', power: 1.75 },
  sky: { color: '#4a63b8', power: 1.5 },
  bounce: { color: '#5c6fb4', power: 0.95 },
  rim: { color: '#b4ccff', power: 1.15 },
  fill: { color: '#c3d2ff', power: 0.95 },
  people: { color: '#ffe6cc', power: 1.5 },
  leaf: 0,
  shadowSpan: 20,
  fur: { color: '#5f86e0', power: 0.13 },
  fog: { near: 38, far: 150 },
  air: {
    zenith: '#0b1338',
    horizon: '#2c3f7c',
    glow: '#6f8fd8',
    glowPower: 0.45,
    clouds: 0.18,
    cloudColor: '#4a5f9c',
    stars: 1,
    disc: '#fff6d8',
    discSize: 0.05,
  },
  outside: { kind: 'snow', color: '#e6eefb' },
  sparkle: 0.3,
  grade: { exposure: 1.12, saturation: 1.08, knee: 0.72 },
  glow: { power: 1.1, halo: 0.7, ground: 0.1 },
  wind: 0.02,
  lamps: propLamps('xmas', XMAS_LAMPS),
};

export const STUDIO_MOOD = STUDIO;

const MAP_MOODS: Readonly<Record<MapId | CloneMapId, Mood>> = {
  parkseung: DAY,
  // 오후로 조금 기운 해. 아파트 앞마당은 북쪽을 보며 걷는다
  dong101: {
    ...DAY,
    sun: { dir: [0.62, 0.6, 0.42], color: '#ffdcab', power: 3.7 },
    sky: { color: '#c0d4f6', power: 2.05 },
    air: {
      ...DAY.air,
      zenith: '#4c97e2',
      horizon: '#e4e8e6',
      glow: '#ffe2b0',
      glowPower: 0.85,
      clouds: 0.68,
    },
  },
  myroom: ROOM,
  xmas: SNOW_NIGHT,
  // 검은 씅질이의 몸짓이 보이게 해를 높이고 테두리 빛을 올린다
  clonePlaza: {
    ...DAY,
    sun: { ...DAY.sun, dir: [-0.42, 0.8, 0.46] },
    rim: { ...DAY.rim, power: 0.9 },
    fur: { ...DAY.fur, power: 0.13 },
  },
  // 벽 너머는 마루가 이어진 것으로 둔다. 하늘은 벽 위로만 보인다
  cloneLiving: {
    ...DAY,
    sun: { dir: [-0.42, 0.82, 0.4], color: '#ffe6bf', power: 3.1 },
    sky: { color: '#fff0dc', power: 2.2 },
    bounce: { color: '#e2bd8c', power: 1.6 },
    rim: { color: '#ffe9cf', power: 1 },
    fur: { ...DAY.fur, power: 0.13 },
    fog: { near: 60, far: 200 },
    air: {
      ...DAY.air,
      zenith: '#f7dcb4',
      horizon: '#fbeedb',
      clouds: 0,
      glowPower: 0.3,
      discSize: 0,
    },
    outside: { kind: 'wood', color: '#e8c795' },
    leaf: 0,
    wind: 0,
  },
};

export const moodOf = (map: MapId | CloneMapId): Mood => MAP_MOODS[map];

const moods = new WeakMap<Scene, Mood>();

/** 이 장면을 그릴 때 쓸 분위기. 정하지 않은 장면은 STUDIO_MOOD로 그린다. 여러 번 불러 바꿀 수 있다 */
export function setMood(scene: Scene, mood: Mood): void {
  moods.set(scene, mood);
}

export const moodIn = (scene: Scene): Mood => moods.get(scene) ?? STUDIO;

/** 하늘 돔이 없는 틈과 안개에 쓰는 지평선 색 */
export const horizonColor = (mood: Mood): Color => new Color(mood.air.horizon);

export const moodFog = (mood: Mood): Fog => new Fog(mood.air.horizon, mood.fog.near, mood.fog.far);

const c = new Color();

/** 선형 색 × 세기를 배열에 쓴다 */
export function writeLight(out: Float32Array, at: number, color: string, power: number): void {
  c.set(color).multiplyScalar(power);
  out[at] = c.r;
  out[at + 1] = c.g;
  out[at + 2] = c.b;
}

/** 화면에 보이는 색(sRGB) 그대로 쓴다. 하늘·안개는 색 변환 뒤에 섞는다 */
export function writeDisplay(out: Float32Array, at: number, color: string): void {
  c.set(color).getRGB(c, SRGBColorSpace);
  out[at] = c.r;
  out[at + 1] = c.g;
  out[at + 2] = c.b;
}

/** 모닥불 일렁임. 서로 어긋나는 사인 셋이라 규칙이 보이지 않는다 */
export function flickerAt(seconds: number, amount: number, seed: number): number {
  if (amount <= 0) return 1;
  const t = seconds * 0.22 + seed * 7.3;
  const n =
    Math.sin(t * 9.1) * 0.5 + Math.sin(t * 15.7 + 1.3) * 0.3 + Math.sin(t * 4.3 + 2.1) * 0.2;
  return 1 + amount * 0.14 * n;
}
