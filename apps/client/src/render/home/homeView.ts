import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Fog,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  PointLight,
  RingGeometry,
  Vector3,
  type MeshLambertMaterial,
  type Raycaster,
  type Texture,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  DEFAULT_HOME_STYLE,
  furnitureCenter,
  furnitureDef,
  furnitureSize,
  MYROOM_DOORWAY,
  ROOM_LIGHT_ID,
  type HomeStyle,
  type MapDef,
  type PlacedFurniture,
} from '@psv/shared';
import { disposeObject } from '../dispose';
import type { Engine } from '../engine';
import type { MapView } from '../sandbox/mapBuilder';
import { LIGHT_PARS, markStatic, moodOf, ROOM_DARK, type Mood } from '../pipeline';
import { createBlocker, type Blocker } from '../sandbox/occlusion';
import { createPropFader } from '../sandbox/propFader';
import {
  BODY_NAME,
  createBoardLook,
  createFurnitureModel,
  furnitureMaterial,
  GLOW_NAME,
  loadPortrait,
  PORTRAIT_ASPECT,
} from './furnitureModels';
import { addFloor, addWallpaper, FRAME_COLORS, styleIdFor } from './homeStyles';
import { ShapeKit } from './shapeKit';

export interface HomeView extends MapView {
  /** 있는 가구는 옮기고, 없는 것은 더하고 뺀다 */
  setLayout(layout: readonly PlacedFurniture[]): void;
  /** 끌고 있는 가구를 임시 자리에 보인다. ok=false면 붉게. null이면 setLayout의 자리로 */
  preview(item: PlacedFurniture | null, ok: boolean): void;
  /** 고른 가구 바닥 윤곽 */
  select(id: string | null): void;
  /** 꾸미기 모드의 칸 선·문 앞 금지 칸 */
  setGrid(visible: boolean): void;
  /** 맞은 가구 id. 놓는 가구가 러그보다 먼저 */
  pick(ray: Raycaster): string | null;
  /** 벽지·바닥·액자를 바꾼다. 모르는 id는 기본으로 본다 */
  setStyle(style: HomeStyle): void;
  /** 꺼진 불의 id(ROOM_LIGHT_ID, 켜고 끄는 가구) */
  setLightsOff(off: ReadonlySet<string>): void;
}

/** 방 불을 켰을 때·껐을 때 가구와 주민이 받는 빛 */
export const roomMood = (dark: boolean): Mood => (dark ? ROOM_DARK : moodOf('myroom'));

const BACKGROUND = '#bcd5dd';
const NIGHT_BACKGROUND = '#2a3154';
const WALL_H = 2.7;
const RAIL_Y = 0.85;
const PREVIEW_LIFT = 0.08;
const GRID_Y = 0.018;
const OUTLINE_Y = 0.022;
const OUTLINE_WIDTH = 0.07;
// 낮은 방석·러그도 손가락으로 집기 쉽게
const MIN_PICK_HEIGHT = 0.35;
const RUG_PICK_HEIGHT = 0.02;
const OK_COLOR = '#ffe14d';
const BAD_COLOR = '#ff4a4a';
const PORTAL_COLOR = '#b57bff';

const FULL_LIGHT = '#ffffff';
const NIGHT_LIGHT = '#8088b4';
const GLOW_RADIUS = 4.5;
/** 방 불을 껐을 때 둘레를 밝히는 가구. forward는 가구 가운데에서 앞으로 나온 거리(m) */
const LAMPS = [
  { id: 'furn_lamp', color: '#ffc070', y: 1.35, forward: 0, power: 4, glow: 1.5 },
  { id: 'furn_tv', color: '#78aeff', y: 1.0, forward: 0.45, power: 3.2, glow: 1.2 },
  { id: 'furn_billboard', color: '#ff62cf', y: 1.2, forward: 0.5, power: 3.2, glow: 1.3 },
] as const;

interface Room {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

// ---------- 방 껍데기 ----------

function wallBase(k: ShapeKit, length: number): void {
  const wainscot = new PlaneGeometry(length, RAIL_Y);
  wainscot.translate(0, RAIL_Y / 2, 0);
  k.add(wainscot, '#f6efe2');
  const panels = Math.round(length);
  for (let i = 0; i < panels; i++) {
    const x = -length / 2 + (length / panels) * (i + 0.5);
    k.box('#e3d8c5', [0.8, 0.5, 0.012], [x, 0.22, 0], { r: 0 });
    k.box('#fbf6ec', [0.74, 0.44, 0.016], [x, 0.25, 0], { r: 0 });
  }
  k.box('#e8b98a', [length, 0.06, 0.05], [0, RAIL_Y - 0.03, 0], { r: 0.015 });
  k.box('#c98d55', [length, 0.13, 0.05], [0, 0, 0], { r: 0.012 });
  k.box('#fff8ec', [length, 0.09, 0.08], [0, WALL_H - 0.09, 0], { r: 0.02 });
  k.box('#f3dfd0', [length + 0.36, 0.05, 0.18], [0, WALL_H - 0.02, -0.09], { r: 0 });
}

const WINDOW = { w: 2.3, h: 1.2, y0: 1.05 };

function addSky(k: ShapeKit, night: boolean): void {
  const { w: W, h: H, y0 } = WINDOW;
  const sky = new PlaneGeometry(W, H, 1, 4);
  sky.translate(0, y0 + H / 2, 0.004);
  const low = new Color(night ? '#4a5a9c' : '#e4f7ff');
  const high = new Color(night ? '#1b2450' : '#7fc8f5');
  k.add(sky, (p) => low.clone().lerp(high, (p.y - y0) / H));
  const disc = (color: string, r: number, x: number, y: number, z: number) =>
    k.cyl(color, r, r, 0.004, [x, y, z], { rot: [Math.PI / 2, 0, 0], seg: 24 });
  if (night) {
    disc('#fff0b8', 0.14, 0.45, 1.98, 0.008);
    for (const [x, y] of [
      [-0.75, 1.75],
      [-0.5, 2.05],
      [-0.28, 1.68],
      [-0.12, 1.98],
      [0.2, 1.72],
      [0.75, 1.62],
    ] as const)
      disc('#ffffff', 0.018, x, y, 0.008);
  } else
    for (const [x, y, r] of [
      [-0.5, 1.88, 0.13],
      [-0.34, 1.93, 0.16],
      [-0.18, 1.87, 0.12],
      [0.42, 1.68, 0.1],
      [0.55, 1.72, 0.13],
      [0.68, 1.67, 0.09],
    ] as const)
      disc('#ffffff', r, x, y, 0.008);
  k.box(night ? '#2c5148' : '#8fd07a', [W, 0.2, 0.01], [0, y0, 0.008], { r: 0 });
  for (const [x, r] of [
    [-0.7, 0.2],
    [-0.1, 0.16],
    [0.5, 0.22],
  ] as const)
    k.ball(night ? '#23433f' : '#74bd64', r, [x, y0 + 0.2, 0.012], { scale: [1.4, 0.7, 0.03] });
}

function addWindow(k: ShapeKit): void {
  const { w: W, h: H, y0 } = WINDOW;
  const white = '#fffdf6';
  for (const s of [-1, 1]) {
    k.box(white, [0.1, H + 0.16, 0.09], [s * (W / 2), y0 - 0.08, 0.03]);
    // 커튼 주름
    for (let i = 0; i < 5; i++)
      k.cyl(
        i % 2 ? '#f39bb0' : '#f9b8c6',
        0.07,
        0.085,
        1.5,
        [s * (W / 2 - 0.2 + i * 0.105), 0.92, 0.12],
        {
          seg: 10,
        },
      );
    k.box('#ffe08a', [0.52, 0.07, 0.2], [s * (W / 2 + 0.01), 1.42, 0.12], { r: 0.03 });
    k.ball('#c98d55', 0.055, [s * (W / 2 + 0.38), 2.43, 0.12], { seg: 10 });
  }
  k.box(white, [W + 0.1, 0.1, 0.09], [0, y0 + H - 0.02, 0.03]);
  k.box(white, [W + 0.24, 0.08, 0.2], [0, y0 - 0.08, 0.08]);
  k.box(white, [0.06, H, 0.06], [0, y0, 0.03]);
  k.box(white, [W, 0.05, 0.05], [0, y0 + H * 0.55, 0.03]);
  k.cyl('#c98d55', 0.03, 0.03, W + 0.7, [0, 2.43 - (W + 0.7) / 2, 0.12], {
    rot: [0, 0, Math.PI / 2],
    seg: 10,
  });
}

const PORTRAIT = { x: 3.1, y: 1.74, size: 0.66 };

function addPicture(k: ShapeKit): void {
  const { x, y, size } = PORTRAIT;
  const panel = (color: string, w: number, z: number, r = 0) =>
    k.box(color, [w, w, 0.02], [x, y - w / 2, z], { r });
  k.box(FRAME_COLORS.wood, [size + 0.22, size + 0.22, 0.05], [x, y - size / 2 - 0.11, 0.025], {
    r: 0.02,
  });
  panel(FRAME_COLORS.mat, size + 0.1, 0.045);
  panel(FRAME_COLORS.back, size, 0.05);
}

/** 액자 안의 씅질이 얼굴(누끼 사진의 오른쪽 정사각형) */
function portraitGeometry(room: Room): BufferGeometry {
  const { x, y, size } = PORTRAIT;
  const { north } = wallSides(room);
  const g = new PlaneGeometry(size, size);
  g.translate(x + north.at[0], y, north.at[1] + 0.062);
  const uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - (1 - uv.getX(i)) / PORTRAIT_ASPECT);
  const white = new Float32Array(g.getAttribute('position').count * 3).fill(1);
  g.setAttribute('color', new BufferAttribute(white, 3));
  return markWall(g, 0, 1, north.at[1]);
}

function addDoor(k: ShapeKit): void {
  const white = '#fffaf0';
  for (const s of [-1, 1]) k.box(white, [0.14, 2.24, 0.1], [s * 0.67, 0, 0.03]);
  k.box(white, [1.62, 0.16, 0.12], [0, 2.2, 0.04]);
  k.box('#ee8a54', [1.22, 2.2, 0.06], [0, 0, 0.02]);
  k.box('#d06f3d', [0.86, 0.7, 0.03], [0, 0.28, 0.05]);
  k.box('#f7a573', [0.74, 0.58, 0.03], [0, 0.34, 0.06]);
  k.cyl(white, 0.29, 0.29, 0.04, [0, 1.53, 0.055], { rot: [Math.PI / 2, 0, 0], seg: 28 });
  k.cyl('#a9ddf5', 0.23, 0.23, 0.05, [0, 1.525, 0.06], { rot: [Math.PI / 2, 0, 0], seg: 28 });
  k.ball('#ffd46b', 0.055, [-0.48, 1.05, 0.09], { seg: 12 });
}

function slabKit({ x0, z0, x1, z1 }: Room): ShapeKit {
  const k = new ShapeKit();
  const flat = (color: string, ax: number, az: number, bx: number, bz: number, y: number) => {
    const g = new PlaneGeometry(bx - ax, bz - az);
    g.rotateX(-Math.PI / 2);
    g.translate((ax + bx) / 2, y, (az + bz) / 2);
    k.add(g, color);
  };
  // 바닥판 둘레: 벽이 사라져도 방이 떠 보이지 않게 두꺼운 테두리를 남긴다
  const t = 0.18;
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  for (const z of [z0 - t / 2, z1 + t / 2])
    k.box('#8a5b3b', [x1 - x0 + t * 2, 0.34, t], [cx, -0.33, z], { r: 0.012 });
  for (const x of [x0 - t / 2, x1 + t / 2])
    k.box('#8a5b3b', [t, 0.34, z1 - z0], [x, -0.33, cz], { r: 0.012 });
  // 문 앞 깔개
  flat('#7f9c86', 5.35, 8.3, 6.65, 8.92, 0.002);
  flat('#b9d2b4', 5.42, 8.37, 6.58, 8.85, 0.0035);
  return k;
}

interface WallSide {
  length: number;
  at: readonly [number, number];
  rotY: number;
  /** 벽마다 다른 밝기(방 모서리가 읽히게) */
  tone: number;
}

type WallName = 'north' | 'south' | 'west' | 'east';

function wallSides({ x0, z0, x1, z1 }: Room): Record<WallName, WallSide> {
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const w = x1 - x0;
  const d = z1 - z0;
  return {
    north: { length: w, at: [cx, z0], rotY: 0, tone: 1.06 },
    south: { length: w, at: [cx, z1], rotY: Math.PI, tone: 1 },
    west: { length: d, at: [x0, cz], rotY: Math.PI / 2, tone: 0.98 },
    east: { length: d, at: [x1, cz], rotY: -Math.PI / 2, tone: 0.94 },
  };
}

/** 버텍스마다 벽면 표시(안쪽 법선 x·z, 안쪽이 되는 값)와 스스로 빛나는지(방 불에 어두워지지 않음)를 단다 */
function markWall(
  g: BufferGeometry,
  nx: number,
  nz: number,
  min: number,
  selfLit = false,
): BufferGeometry {
  const n = g.getAttribute('position').count;
  const wall = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) wall.set([nx, nz, min, selfLit ? 1 : 0], i * 4);
  g.setAttribute('wall', new BufferAttribute(wall, 4));
  g.deleteAttribute('normal');
  return g;
}

function wallGeometry(
  { at, rotY, tone }: WallSide,
  build: (k: ShapeKit) => void,
  selfLit = false,
): BufferGeometry {
  const k = new ShapeKit();
  build(k);
  const g = k.build({ bake: true, gain: tone });
  g.rotateY(rotY).translate(at[0], 0, at[1]);
  const nx = Math.round(Math.sin(rotY));
  const nz = Math.round(Math.cos(rotY));
  return markWall(g, nx, nz, nx * at[0] + nz * at[1], selfLit);
}

const floorGeometry = (k: ShapeKit) => markWall(k.build({ bake: true }), 0, 0, -1);

function mergeParts(parts: BufferGeometry[]): BufferGeometry {
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
}

function shellGeometry(room: Room): BufferGeometry {
  const { north, south, west, east } = wallSides(room);
  return mergeParts([
    floorGeometry(slabKit(room)),
    wallGeometry(north, (k) => {
      wallBase(k, north.length);
      addWindow(k);
    }),
    wallGeometry(south, (k) => {
      wallBase(k, south.length);
      addDoor(k);
    }),
    wallGeometry(west, (k) => wallBase(k, west.length)),
    wallGeometry(east, (k) => wallBase(k, east.length)),
  ]);
}

function wallpaperGeometry(room: Room, id: string): BufferGeometry {
  return mergeParts(
    Object.values(wallSides(room)).map((side) =>
      wallGeometry(side, (k) =>
        addWallpaper(k, id, {
          x0: -side.length / 2,
          y0: RAIL_Y,
          x1: side.length / 2,
          y1: WALL_H,
        }),
      ),
    ),
  );
}

function flooringGeometry({ x0, z0, x1, z1 }: Room, id: string): BufferGeometry {
  const k = new ShapeKit();
  addFloor(k, id, { x0, y0: z0, x1, y1: z1 });
  return floorGeometry(k);
}

/** 낮에만 보이는 것: 창밖 하늘과 바닥판 밑 그림자(밤 배경에서는 그림자가 더 밝게 떠 보인다) */
function dayGeometry(room: Room): BufferGeometry {
  const { x0, z0, x1, z1 } = room;
  const shadow = new ShapeKit().box(
    '#a4bfc9',
    [x1 - x0 + 1.1, 0.01, z1 - z0 + 1.1],
    [(x0 + x1) / 2, -0.34, (z0 + z1) / 2],
    { r: 0 },
  );
  return mergeParts([
    floorGeometry(shadow),
    wallGeometry(wallSides(room).north, (k) => addSky(k, false)),
  ]);
}

interface ShellLight {
  /** 방 불을 껐을 때 남는 밝기. 켜면 흰색 1 */
  readonly ambient: Color;
  /** 스탠드·텔레비전·전광판 빛의 자리와 색(꺼지면 검정) */
  readonly at: readonly Vector3[];
  readonly glow: readonly Color[];
}

/** 조명 없는 재질이라 스탠드·텔레비전·전광판 둘레의 빛은 셰이더에서 직접 더한다 */
function shellMaterial(light: ShellLight, map: Texture | null = null): MeshBasicMaterial {
  const material = new MeshBasicMaterial({
    vertexColors: true,
    fog: false,
    map,
    transparent: map !== null,
  });
  // 카메라가 벽 바깥이면 벽에 달린 창·문까지 통째로 접는다(면 방향만으로는 액자 옆면·커튼이 남는다)
  material.onBeforeCompile = (shader) => {
    shader.uniforms.homeAmbient = { value: light.ambient };
    shader.uniforms.homeLightAt = { value: light.at };
    shader.uniforms.homeGlow = { value: light.glow };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec4 wall;
        varying vec4 vHome;
        varying float vFloor;`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vHome = vec4((modelMatrix * vec4(transformed, 1.0)).xyz, wall.w);
        vFloor = dot(wall.xy, wall.xy) < 0.5 ? 1.0 : 0.0;
        if (dot(wall.xy, cameraPosition.xz) < wall.z) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 homeAmbient;
        uniform vec3 homeLightAt[${LAMPS.length}];
        uniform vec3 homeGlow[${LAMPS.length}];
        varying vec4 vHome;
        varying float vFloor;
        ${LIGHT_PARS}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 homeLit = homeAmbient;
        for (int i = 0; i < ${LAMPS.length}; i++) {
          float k = max(0.0, 1.0 - distance(vHome.xyz, homeLightAt[i]) / ${GLOW_RADIUS.toFixed(1)});
          homeLit += homeGlow[i] * k * k;
        }
        // 가구·주민·씅질이의 그림자는 바닥에만 옅게 진다. 불을 끄면 homeAmbient만큼 함께 약해진다
        if (vFloor > 0.5 && vHome.y > -0.05)
          homeLit -= homeAmbient * vec3(0.3, 0.34, 0.32) * (1.0 - psvShadow(vHome.xyz, vec3(0.0, 1.0, 0.0)));
        diffuseColor.rgb *= mix(min(homeLit, vec3(1.0)), vec3(1.0), vHome.w);`,
      );
  };
  return material;
}

// ---------- 바닥 표시 ----------

/** 위를 보는 반투명 사각형 모음(RGBA 버텍스 컬러) */
function overlayGeometry(
  quads: readonly { p: readonly (readonly [number, number])[]; color: string; alpha: number }[],
  y: number,
): BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const c = new Color();
  for (const q of quads) {
    c.set(q.color);
    for (const i of [0, 1, 2, 0, 2, 3]) {
      const [x, z] = q.p[i] ?? [0, 0];
      pos.push(x, y, z);
      col.push(c.r, c.g, c.b, q.alpha);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(col), 4));
  return g;
}

const rect = (x0: number, z0: number, x1: number, z1: number) =>
  [
    [x0, z0],
    [x0, z1],
    [x1, z1],
    [x1, z0],
  ] as const;

function overlayMaterial(color = '#ffffff'): MeshBasicMaterial {
  const m = new MeshBasicMaterial({
    color,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    fog: false,
  });
  m.forceSinglePass = true;
  return m;
}

function buildGrid({ x0, z0, x1, z1 }: Room): Mesh {
  const quads: Parameters<typeof overlayGeometry>[0][number][] = [];
  const t = 0.015;
  const line = { color: '#ffffff', alpha: 0.75 };
  for (let x = x0; x <= x1; x++) quads.push({ p: rect(x - t, z0, x + t, z1), ...line });
  for (let z = z0; z <= z1; z++) quads.push({ p: rect(x0, z - t, x1, z + t), ...line });
  for (const { cx, cz } of MYROOM_DOORWAY) {
    quads.push({ p: rect(cx, cz, cx + 1, cz + 1), color: '#ff5a4d', alpha: 0.28 });
    // 빗금: x + z = c 인 띠를 칸 안에서 자른다
    const ends = (c: number) => [Math.max(0, c - 1), Math.min(1, c)] as const;
    for (const c of [0.1, 0.6, 1.1, 1.6]) {
      const [a0, a1] = ends(c);
      const [b0, b1] = ends(c + 0.2);
      quads.push({
        p: [
          [cx + a0, cz + a1],
          [cx + b0, cz + b1],
          [cx + b1, cz + b0],
          [cx + a1, cz + a0],
        ],
        color: '#ff3b30',
        alpha: 0.5,
      });
    }
  }
  const mesh = new Mesh(overlayGeometry(quads, GRID_Y), overlayMaterial());
  mesh.name = 'HomeGrid';
  mesh.renderOrder = 1;
  mesh.visible = false;
  return mesh;
}

function outlineGeometry(w: number, d: number): BufferGeometry {
  const t = OUTLINE_WIDTH;
  const x = w / 2;
  const z = d / 2;
  return overlayGeometry(
    [
      rect(-x - t, -z - t, x + t, -z),
      rect(-x - t, z, x + t, z + t),
      rect(-x - t, -z, -x, z),
      rect(x, -z, x + t, z),
    ].map((p) => ({ p, color: '#ffffff', alpha: 1 })),
    OUTLINE_Y,
  );
}

/** 나가는 문 표시. 마을 포털과 같은 고리·빛기둥이지만 벽을 넘지 않게 작다 */
function buildPortalMarker(map: MapDef): { group: Group; material: MeshBasicMaterial } {
  const ring = new RingGeometry(0.38, 0.56, 32);
  ring.rotateX(-Math.PI / 2);
  ring.translate(0, 0.024, 0);
  const beam = new CylinderGeometry(0.46, 0.46, 1.5, 32, 1, true);
  beam.translate(0, 0.77, 0);
  const paint = (g: BufferGeometry, alpha: (y: number) => number) => {
    const p = g.getAttribute('position');
    const c = new Float32Array(p.count * 4);
    for (let i = 0; i < p.count; i++) c.set([1, 1, 1, alpha(p.getY(i))], i * 4);
    g.setAttribute('color', new BufferAttribute(c, 4));
  };
  paint(ring, () => 0.85);
  paint(beam, (y) => (y < 0.1 ? 0.4 : 0));
  const geometry = mergeGeometries([ring, beam]);
  ring.dispose();
  beam.dispose();
  const material = overlayMaterial(PORTAL_COLOR);
  const group = new Group();
  group.name = 'Portal';
  group.visible = false;
  for (const { at } of map.portals) {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(at.x, 0, at.z);
    mesh.renderOrder = 2;
    group.add(mesh);
  }
  return { group, material };
}

// ---------- 조립 ----------

interface Piece {
  readonly model: Group;
  readonly height: number;
  readonly solid: boolean;
  /** setLayout이 정한 자리. null이면 미리보기로만 나와 있다 */
  home: PlacedFurniture | null;
  /** 지금 보이는 자리 */
  shown: PlacedFurniture;
  /** 지금 자리에서 가리는 면. 옮기면 비운다 */
  blocker: Blocker | null;
}

function blockerOf(piece: Piece): Blocker | null {
  if (piece.blocker) return piece.blocker;
  const body = piece.model.children.find((c): c is Mesh => c.name === BODY_NAME);
  if (!body) return null;
  body.updateWorldMatrix(true, false);
  piece.blocker = createBlocker(body.geometry, body.matrixWorld);
  return piece.blocker;
}

function setMaterial(piece: Piece, material: MeshLambertMaterial): void {
  for (const child of piece.model.children)
    if (child instanceof Mesh && child.name === BODY_NAME) child.material = material;
}

function show(piece: Piece, item: PlacedFurniture, lift = 0): void {
  const c = furnitureCenter(item);
  piece.shown = item;
  piece.blocker = null;
  piece.model.position.set(c.x, lift, c.z);
  piece.model.rotation.y = (item.rot * Math.PI) / 2;
}

/** 마이룸 하나. 액자와 전광판에 쓰는 사진만 따로 받아 오고, 못 받아도 방은 그대로 뜬다 */
export function buildHome(engine: Engine, map: MapDef): Promise<HomeView> {
  const room: Room = { x0: 1, z0: 1, x1: map.widthCells - 1, z1: map.depthCells - 1 };
  const root = new Group();
  root.name = `Map_${map.id}`;
  markStatic(root);
  const portal = buildPortalMarker(map);
  const grid = buildGrid(room);
  const furniture = new Group();
  furniture.name = 'Furniture';
  const shellLight: ShellLight = {
    ambient: new Color(FULL_LIGHT),
    at: LAMPS.map(() => new Vector3()),
    glow: LAMPS.map(() => new Color(0)),
  };
  const roomMaterial = shellMaterial(shellLight);
  const roomMesh = (name: string, geometry: BufferGeometry) => {
    const mesh = new Mesh(geometry, roomMaterial);
    mesh.name = name;
    root.add(mesh);
    return mesh;
  };
  roomMesh('HomeShell', shellGeometry(room));
  const day = roomMesh('HomeDay', dayGeometry(room));
  const night = roomMesh(
    'HomeNight',
    wallGeometry(wallSides(room).north, (k) => addSky(k, true), true),
  );
  night.visible = false;
  const picture = new Group();
  picture.name = 'HomePicture';
  picture.visible = false;
  picture.add(new Mesh(wallGeometry(wallSides(room).north, addPicture), roomMaterial));
  root.add(picture);
  const board = createBoardLook();
  loadPortrait().then(
    (texture) => {
      if (disposed) {
        texture.dispose();
        return;
      }
      texture.anisotropy = Math.min(4, engine.renderer.capabilities.getMaxAnisotropy());
      const portrait = new Mesh(portraitGeometry(room), shellMaterial(shellLight, texture));
      portrait.name = 'HomePortrait';
      picture.add(portrait);
      board.setPhoto(texture);
    },
    () => undefined,
  );
  let style: HomeStyle = { ...DEFAULT_HOME_STYLE };
  const wallpaper = roomMesh('HomeWallpaper', wallpaperGeometry(room, style.wall));
  const flooring = roomMesh('HomeFlooring', flooringGeometry(room, style.floor));
  root.add(grid, furniture, portal.group);

  // 조명 수가 바뀌면 모든 재질의 셰이더를 다시 컴파일하므로 늘 모두 두고 세기만 바꾼다
  const pointLights = LAMPS.map(({ id, color }) => {
    const light = new PointLight(color, 0, 6, 1);
    light.name = `Light_${id}`;
    root.add(light);
    return light;
  });
  const background = new Color(BACKGROUND);
  const fog = new Fog(BACKGROUND, 90, 260);
  let lightsOff: ReadonlySet<string> = new Set();

  const outline = new Mesh(outlineGeometry(1, 1), overlayMaterial(OK_COLOR));
  outline.name = 'HomeOutline';
  outline.renderOrder = 1;
  outline.visible = false;
  root.add(outline);
  let outlineSize = '1x1';

  const tint = (color: string, emissive: string) => {
    const m = furnitureMaterial().clone();
    m.color.set(color);
    m.emissive.set(emissive);
    return m;
  };
  const okMaterial = tint('#a6f0a6', '#0c3a16');
  const badMaterial = tint('#ff6a60', '#4a0808');

  const pieces = new Map<string, Piece>();
  const fader = createPropFader([]);
  const solids: Blocker[] = [];
  let selected: string | null = null;
  let previewing: { id: string; ok: boolean } | null = null;
  let clock = 0;
  let disposed = false;

  const add = (item: PlacedFurniture, home: PlacedFurniture | null): Piece | null => {
    const def = furnitureDef(item.id);
    if (!def) return null;
    const model = createFurnitureModel(item.id, board);
    // 몸통만 잰다. 전광판에서 번지는 빛은 높이가 아니다
    const height = new Box3().setFromObject(model.children[0] ?? model).max.y;
    const piece: Piece = { model, height, solid: def.solid, home, shown: item, blocker: null };
    pieces.set(item.id, piece);
    furniture.add(model);
    show(piece, item);
    return piece;
  };

  const remove = (id: string) => {
    const piece = pieces.get(id);
    if (!piece) return;
    setMaterial(piece, furnitureMaterial());
    disposeObject(piece.model);
    pieces.delete(id);
  };

  const refreshLights = () => {
    const dark = lightsOff.has(ROOM_LIGHT_ID);
    shellLight.ambient.set(dark ? NIGHT_LIGHT : FULL_LIGHT);
    background.set(dark ? NIGHT_BACKGROUND : BACKGROUND);
    fog.color.copy(background);
    day.visible = !dark;
    night.visible = dark;
    LAMPS.forEach((lamp, i) => {
      const light = pointLights[i];
      const at = shellLight.at[i];
      const glow = shellLight.glow[i];
      if (!light || !at || !glow) return;
      const piece = pieces.get(lamp.id);
      const on = piece !== undefined && !lightsOff.has(lamp.id);
      const lit = piece?.model.getObjectByName(GLOW_NAME);
      // 끌고 있는 동안에는 초록·붉은 색이 갓과 화면에도 보이게 빛나는 면을 숨긴다
      if (lit) lit.visible = on && previewing?.id !== lamp.id;
      if (piece) {
        const angle = piece.model.rotation.y;
        const { x, z } = piece.model.position;
        at.set(x + Math.sin(angle) * lamp.forward, lamp.y, z + Math.cos(angle) * lamp.forward);
        light.position.copy(at);
      }
      light.intensity = dark && on ? lamp.power : 0;
      glow.set(lamp.color).multiplyScalar(dark && on ? lamp.glow : 0);
    });
  };

  const refreshOutline = () => {
    const item = selected === null ? undefined : pieces.get(selected)?.shown;
    const def = item && furnitureDef(item.id);
    outline.visible = def !== undefined;
    if (!item || !def) return;
    const { w, d } = furnitureSize(def, item.rot);
    const size = `${w}x${d}`;
    if (size !== outlineSize) {
      outline.geometry.dispose();
      outline.geometry = outlineGeometry(w, d);
      outlineSize = size;
    }
    const c = furnitureCenter(item);
    outline.position.set(c.x, 0, c.z);
    const bad = previewing?.id === selected && !previewing.ok;
    outline.material.color.set(bad ? BAD_COLOR : OK_COLOR);
  };

  const endPreview = () => {
    if (!previewing) return;
    const { id } = previewing;
    previewing = null;
    const piece = pieces.get(id);
    if (!piece) return;
    if (!piece.home) {
      remove(id);
      return;
    }
    setMaterial(piece, furnitureMaterial());
    show(piece, piece.home);
  };

  const box = new Box3();
  const hit = new Vector3();

  return Promise.resolve({
    root,
    background,
    mood: roomMood(false),
    fog,
    setDecorations() {},
    setResidents() {},
    setSwingRiders() {},
    swingSeat: () => false,
    decoration: () => undefined,
    fader,
    // 벽은 넣지 않는다: 방이 네모라 카메라와 씅질이 사이에 오는 벽은 shellMaterial이 접어 그리지 않는다
    solids() {
      solids.length = 0;
      for (const piece of pieces.values()) {
        const blocker = blockerOf(piece);
        if (blocker) solids.push(blocker);
      }
      return solids;
    },
    setOpenPortals(open) {
      portal.group.visible = open.length > 0;
    },
    update(dtMs) {
      clock += dtMs;
      const k = 0.8 + 0.2 * Math.sin(clock / 400);
      portal.material.opacity = k;
      outline.material.opacity = k;
      board.halo.opacity = 0.78 + 0.22 * Math.sin(clock / 620);
    },
    setLayout(layout) {
      if (disposed) return;
      const next = new Map(layout.map((i) => [i.id, i]));
      for (const [id, piece] of pieces) {
        if (next.has(id)) continue;
        // 끌고 있는 동안에는 남겨 두고 미리보기가 끝날 때 뺀다
        if (previewing?.id === id) piece.home = null;
        else remove(id);
      }
      for (const item of next.values()) {
        const piece = pieces.get(item.id);
        if (!piece) {
          add(item, item);
          continue;
        }
        piece.home = item;
        if (previewing?.id !== item.id) show(piece, item);
      }
      refreshOutline();
      refreshLights();
    },
    preview(item, ok) {
      if (disposed) return;
      if (previewing && previewing.id !== item?.id) endPreview();
      if (item) {
        const piece = pieces.get(item.id) ?? add(item, null);
        if (piece) {
          previewing = { id: item.id, ok };
          setMaterial(piece, ok ? okMaterial : badMaterial);
          show(piece, item, PREVIEW_LIFT);
        }
      }
      refreshOutline();
      refreshLights();
    },
    select(id) {
      selected = id;
      refreshOutline();
    },
    setGrid(visible) {
      grid.visible = visible;
    },
    setStyle(next) {
      if (disposed) return;
      const wall = styleIdFor('wall', next.wall);
      const floor = styleIdFor('floor', next.floor);
      if (wall !== style.wall) {
        wallpaper.geometry.dispose();
        wallpaper.geometry = wallpaperGeometry(room, wall);
      }
      if (floor !== style.floor) {
        flooring.geometry.dispose();
        flooring.geometry = flooringGeometry(room, floor);
      }
      const frame = styleIdFor('frame', next.frame);
      picture.visible = frame === 'frame_seungjil';
      style = { wall, floor, frame };
    },
    setLightsOff(off) {
      if (disposed) return;
      lightsOff = new Set(off);
      refreshLights();
    },
    pick(ray) {
      let best: { id: string; solid: boolean; dist: number } | null = null;
      for (const [id, piece] of pieces) {
        const def = furnitureDef(id);
        if (!def) continue;
        const { w, d } = furnitureSize(def, piece.shown.rot);
        const { x, z } = furnitureCenter(piece.shown);
        const h = piece.solid ? Math.max(piece.height, MIN_PICK_HEIGHT) : RUG_PICK_HEIGHT;
        box.min.set(x - w / 2, 0, z - d / 2);
        box.max.set(x + w / 2, h, z + d / 2);
        if (!ray.ray.intersectBox(box, hit)) continue;
        const dist = hit.distanceTo(ray.ray.origin);
        const closer = !best || (piece.solid === best.solid ? dist < best.dist : piece.solid);
        if (closer) best = { id, solid: piece.solid, dist };
      }
      return best?.id ?? null;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      fader.dispose();
      disposeObject(root);
      okMaterial.dispose();
      badMaterial.dispose();
      board.dispose();
      pieces.clear();
    },
  });
}
