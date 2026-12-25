import {
  BufferGeometry,
  Color,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Shape,
  Sphere,
  SphereGeometry,
  SRGBColorSpace,
  TextureLoader,
  WebGLRenderer,
  type Material,
  type Texture,
} from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FURNITURE, furnitureDef, type FurnitureId } from '@psv/shared';
import { disposeObject, markShared } from '../dispose';
import { STUDIO_MOOD, withStandaloneLight } from '../pipeline';
import { addCatFace, BLACK_CAT, ShapeKit } from './shapeKit';

// 기본 조명(반구광 + 해)에서 윗면이 하얗게 날아가지 않을 밝기
const LIT_GAIN = 0.68;

const WOOD = '#c98d55';
const WOOD_LIGHT = '#e2b27a';
const WOOD_DARK = '#8f5a34';
const CREAM = '#fff3df';
const PINK = '#f7a9b8';
const MINT = '#9fd8c4';
const BLUE = '#8db8e8';
const YELLOW = '#ffd46b';
const RED = '#e4685f';
const GREEN = '#63ad5b';
const INK = '#3a3540';

const SIDES = [-1, 1] as const;

function legs(k: ShapeKit, color: string, x: number, z: number, h: number, r: number): void {
  for (const sx of SIDES)
    for (const sz of SIDES) k.cyl(color, r, r * 0.75, h, [sx * x, 0, sz * z], { seg: 10 });
}

function seat(k: ShapeKit, w: number, cushions: number, body: string, soft: string): void {
  const inner = w - 0.4;
  legs(k, WOOD_DARK, w / 2 - 0.12, 0.34, 0.12, 0.04);
  k.box(body, [w, 0.22, 0.88], [0, 0.09, 0], { r: 0.06 });
  k.box(body, [w - 0.06, 0.78, 0.26], [0, 0.14, -0.32], { r: 0.11 });
  for (const s of SIDES)
    k.box(body, [0.22, 0.52, 0.88], [s * (w / 2 - 0.11), 0.1, 0.02], { r: 0.1 });
  const cw = inner / cushions;
  for (let i = 0; i < cushions; i++) {
    const x = -inner / 2 + cw * (i + 0.5);
    k.box(soft, [cw - 0.015, 0.18, 0.64], [x, 0.27, 0.13], { r: 0.06 });
    k.box(soft, [cw - 0.03, 0.42, 0.16], [x, 0.44, -0.18], { r: 0.07, rot: [-0.12, 0, 0] });
  }
}

/** 숨숨집 입구. 씅질이의 귀와 어깨가 지나가는 크기 */
const DOOR = { r: 0.37, h: 0.66 } as const;
const HOUSE_FLOOR = 0.09;

/** 바닥에 선 아치. halfW = 반폭, h = 바닥에서 꼭대기까지, r = 위 모서리 둥글기 */
function archShape(halfW: number, h: number, r: number): Shape {
  const top = HOUSE_FLOOR + h;
  return new Shape()
    .moveTo(-halfW, HOUSE_FLOOR)
    .lineTo(halfW, HOUSE_FLOOR)
    .lineTo(halfW, top - r)
    .absarc(halfW - r, top - r, r, 0, Math.PI / 2, false)
    .lineTo(-halfW + r, top)
    .absarc(-halfW + r, top - r, r, Math.PI / 2, Math.PI, false)
    .lineTo(-halfW, HOUSE_FLOOR);
}

/** 모양을 +z로 depth만큼 민다. z = 뒷면 */
function extruded(shape: Shape, depth: number, z: number): BufferGeometry {
  const flat = new ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 8 });
  const g = toCreasedNormals(flat, 0.6);
  if (g !== flat) flat.dispose();
  return g.translate(0, 0, z);
}

const BOARD_Y = 1.22;
const BOARD_STARS = [
  [-0.65, 1.52, 0.09],
  [0.66, 1.45, 0.07],
  [-0.62, 0.92, 0.06],
  [0.64, 0.95, 0.09],
] as const;

function starShape(r: number): Shape {
  const star = new Shape().moveTo(r, 0);
  for (let i = 1; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const d = i % 2 ? r * 0.35 : r;
    star.lineTo(Math.cos(a) * d, Math.sin(a) * d);
  }
  return star;
}

/** 전광판 화면: 왼쪽 위 from에서 오른쪽 아래 to로 */
function boardScreen(k: ShapeKit, from: string, to: string, z: number): void {
  const screen = new PlaneGeometry(1.7, 1.02, 8, 6);
  screen.translate(0, BOARD_Y, z);
  const a = new Color(from);
  const b = new Color(to);
  k.add(screen, (p) => a.clone().lerp(b, (p.x + 0.85) / 3.4 + (1.73 - p.y) / 2.04));
}

/** 전광판 테두리를 도는 네온관 두 줄(바깥, 안쪽). r = 관 반지름 */
function neonFrame(k: ShapeKit, outer: string, inner: string, r: number): void {
  for (const [color, w, h, t] of [
    [outer, 1.81, 1.13, r],
    [inner, 1.7, 1.02, r * 0.6],
  ] as const) {
    for (const s of SIDES) {
      const y = BOARD_Y - t;
      k.box(color, [w + t * 2, t * 2, t * 2], [0, y + (s * h) / 2, 0.09], { r: t });
      k.box(color, [t * 2, h, t * 2], [(s * w) / 2, BOARD_Y - h / 2, 0.09], { r: t });
    }
  }
}

const BUILD: Record<FurnitureId, (k: ShapeKit) => void> = {
  furn_cushion(k) {
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      k.ball(i % 2 ? CREAM : PINK, 0.15, [Math.cos(a) * 0.3, 0.09, Math.sin(a) * 0.3], {
        scale: [1, 0.6, 1],
      });
    }
    k.cyl('#fbc3cd', 0.27, 0.32, 0.14, [0, 0.01, 0]);
    k.ball(RED, 0.05, [0, 0.15, 0], { scale: [1, 0.5, 1] });
  },

  furn_chair(k) {
    legs(k, WOOD, 0.3, 0.3, 0.42, 0.045);
    k.box(WOOD_LIGHT, [0.76, 0.07, 0.76], [0, 0.38, 0], { r: 0.03 });
    k.box(MINT, [0.62, 0.05, 0.6], [0, 0.44, 0.04], { r: 0.024 });
    for (const s of SIDES) k.cyl(WOOD, 0.035, 0.045, 0.6, [s * 0.31, 0.42, -0.33], { seg: 10 });
    k.box(WOOD_LIGHT, [0.76, 0.17, 0.08], [0, 0.92, -0.33], { r: 0.035 });
    k.box(WOOD_LIGHT, [0.6, 0.09, 0.05], [0, 0.68, -0.33], { r: 0.02 });
  },

  furn_armchair(k) {
    seat(k, 0.92, 1, '#e8a94f', '#ffd68e');
  },

  furn_sofa(k) {
    seat(k, 2.9, 3, '#6f9fd2', '#a9cbee');
    // 앉는 자리를 비우고 팔걸이에 기대 세운다
    k.box(YELLOW, [0.14, 0.36, 0.4], [-1.15, 0.44, 0.1], { r: 0.065, rot: [0, 0, 0.14] });
    k.box(PINK, [0.14, 0.36, 0.4], [1.15, 0.44, 0.1], { r: 0.065, rot: [0, 0, -0.14] });
  },

  furn_bed(k) {
    legs(k, WOOD_DARK, 0.84, 1.32, 0.14, 0.06);
    k.box(WOOD, [1.88, 0.22, 2.86], [0, 0.1, 0], { r: 0.05 });
    k.box(WOOD_LIGHT, [1.92, 1.02, 0.12], [0, 0.08, -1.39], { r: 0.055 });
    k.box(WOOD, [1.6, 0.5, 0.04], [0, 0.5, -1.33], { r: 0.018 });
    k.box(WOOD_LIGHT, [1.92, 0.46, 0.1], [0, 0.08, 1.4], { r: 0.045 });
    k.box(CREAM, [1.76, 0.26, 2.66], [0, 0.25, 0], { r: 0.08 });
    k.box('#8fb9e6', [1.86, 0.34, 1.86], [0, 0.21, 0.39], { r: 0.09 });
    k.box('#dcecff', [1.88, 0.35, 0.34], [0, 0.215, -0.5], { r: 0.09 });
    for (const x of [-0.6, 0, 0.6])
      for (const z of [0.5, 1.05]) k.cyl(YELLOW, 0.07, 0.07, 0.012, [x, 0.545, z], { seg: 12 });
    for (const s of SIDES)
      k.box('#ffffff', [0.74, 0.18, 0.44], [s * 0.46, 0.47, -1.0], { r: 0.085, rot: [0.15, 0, 0] });
  },

  furn_low_table(k) {
    legs(k, WOOD_DARK, 0.76, 0.3, 0.32, 0.06);
    k.box(WOOD_DARK, [1.66, 0.07, 0.68], [0, 0.25, 0]);
    k.box(WOOD, [1.88, 0.07, 0.88], [0, 0.31, 0], { r: 0.034 });
    // 밥그릇·국그릇과 생선 접시. 가운데는 씅질이 자리라 비운다
    k.cyl('#7fb0d8', 0.12, 0.07, 0.09, [-0.7, 0.38, 0.18]);
    k.ball('#ffffff', 0.105, [-0.7, 0.465, 0.18], { scale: [1, 0.6, 1] });
    k.cyl(RED, 0.11, 0.07, 0.08, [-0.68, 0.38, -0.18]);
    k.cyl('#c98f4a', 0.095, 0.095, 0.01, [-0.68, 0.455, -0.18]);
    k.cyl(CREAM, 0.2, 0.14, 0.03, [0.65, 0.38, 0], { scale: [1.15, 1, 0.8] });
    k.ball('#7d97ab', 0.13, [0.62, 0.43, 0], { scale: [1, 0.35, 0.45] });
    k.cyl('#7d97ab', 0, 0.07, 0.1, [0.78, 0.38, 0], {
      seg: 4,
      rot: [0, 0, 1.57],
      scale: [1, 1, 0.5],
    });
  },

  furn_desk(k) {
    k.box(WOOD_LIGHT, [1.9, 0.07, 0.88], [0, 0.68, 0], { r: 0.03 });
    k.box(WOOD, [0.52, 0.66, 0.76], [0.64, 0.02, 0], { r: 0.025 });
    for (const y of [0.07, 0.27, 0.47]) {
      k.box(CREAM, [0.44, 0.17, 0.04], [0.64, y, 0.38], { r: 0.018 });
      k.ball(WOOD_DARK, 0.026, [0.64, y + 0.085, 0.41], { seg: 8 });
    }
    for (const z of [-0.34, 0.34]) k.box(WOOD, [0.09, 0.68, 0.09], [-0.86, 0, z]);
    k.box(WOOD, [1.3, 0.28, 0.04], [-0.24, 0.4, -0.36]);
    // 스탠드·책·연필꽂이
    k.cyl(MINT, 0.11, 0.12, 0.03, [-0.72, 0.75, -0.26]);
    k.cyl(MINT, 0.018, 0.018, 0.36, [-0.72, 0.76, -0.26], { seg: 8 });
    k.cyl(MINT, 0.06, 0.15, 0.16, [-0.68, 1.06, -0.2], { rot: [0.35, 0, 0.25] });
    k.box(RED, [0.34, 0.05, 0.25], [0.68, 0.75, -0.24], { rot: [0, 0.2, 0] });
    k.box(BLUE, [0.3, 0.05, 0.22], [0.68, 0.8, -0.24], { rot: [0, -0.1, 0] });
    k.cyl(PINK, 0.06, 0.055, 0.13, [0.42, 0.75, -0.3], { seg: 12 });
    k.cyl(YELLOW, 0.013, 0.013, 0.2, [0.41, 0.8, -0.3], { seg: 6, rot: [0, 0, 0.15] });
    k.cyl(GREEN, 0.013, 0.013, 0.2, [0.44, 0.8, -0.29], { seg: 6, rot: [0.1, 0, -0.2] });
  },

  furn_kotatsu(k) {
    const s = Math.SQRT2;
    k.cyl(CREAM, 0.92 * s, 0.96 * s, 0.07, [0, 0, 0], { seg: 4, flat: true });
    k.cyl('#d9605c', 0.76 * s, 0.92 * s, 0.33, [0, 0.06, 0], { seg: 4, flat: true });
    // 이불 무늬: 네 면에 조각보
    const tilt = Math.atan2(0.16, 0.33);
    for (let side = 0; side < 4; side++)
      k.within([0, 0, 0], [0, (side * Math.PI) / 2, 0], [1, 1, 1], () => {
        for (const [i, x] of [-0.6, -0.2, 0.2, 0.6].entries())
          k.box(i % 2 ? YELLOW : '#ffc9c0', [0.2, 0.2, 0.02], [x, 0.11, 0.848], {
            r: 0.008,
            rot: [-tilt, 0, 0],
          });
      });
    k.box(WOOD, [1.62, 0.07, 1.62], [0, 0.38, 0], { r: 0.034 });
    k.box(WOOD_LIGHT, [1.42, 0.012, 1.42], [0, 0.444, 0], { r: 0.005 });
    k.cyl('#7d5236', 0.23, 0.14, 0.09, [0.5, 0.45, -0.46]);
    for (const [x, y, z] of [
      [0.42, 0.56, -0.42],
      [0.58, 0.56, -0.42],
      [0.5, 0.56, -0.56],
      [0.5, 0.67, -0.46],
    ] as const) {
      k.ball('#ff9a2e', 0.09, [x, y, z], { scale: [1, 0.85, 1] });
      k.ball(GREEN, 0.022, [x, y + 0.078, z], { seg: 6 });
    }
    k.cyl(BLUE, 0.07, 0.055, 0.11, [-0.52, 0.45, 0.4], { seg: 14 });
    k.cyl('#8bbf6a', 0.056, 0.056, 0.004, [-0.52, 0.558, 0.4], { seg: 14 });
  },

  furn_bookshelf(k) {
    const z = -0.18;
    k.box(WOOD_DARK, [1.8, 1.7, 0.06], [0, 0.04, z - 0.23]);
    for (const s of SIDES) k.box(WOOD, [0.08, 1.78, 0.54], [s * 0.9, 0, z], { r: 0.025 });
    for (const y of [0.05, 0.62, 1.18, 1.72])
      k.box(WOOD_LIGHT, [1.82, 0.07, 0.54], [0, y, z], { r: 0.02 });
    const colors = [RED, YELLOW, BLUE, MINT, PINK, '#a98bd6', CREAM, GREEN];
    [0.12, 0.69, 1.25].forEach((y, row) => {
      let x = -0.82;
      for (let i = 0; x < (row === 1 ? 0.2 : 0.62); i++) {
        const n = i * 7 + row * 5;
        const w = 0.075 + (n % 3) * 0.02;
        const h = 0.32 + (n % 4) * 0.03;
        k.box(
          colors[(i * 3 + row) % colors.length] ?? RED,
          [w, h, 0.34],
          [x + w / 2, y, z + 0.06],
          {
            r: 0.012,
          },
        );
        x += w + 0.008;
      }
      if (row !== 1)
        k.box(colors[row + 3] ?? RED, [0.08, 0.36, 0.34], [0.75, y - 0.005, z + 0.06], {
          r: 0.012,
          rot: [0, 0, 0.28],
        });
    });
    // 가운데 칸 장식: 작은 화분과 공
    k.cyl('#d97f55', 0.1, 0.075, 0.13, [0.42, 0.69, z + 0.08]);
    for (const [x, h] of [
      [0.36, 0.1],
      [0.42, 0.15],
      [0.48, 0.1],
    ] as const)
      k.ball(GREEN, 0.075, [x, 0.8 + h, z + 0.08], { seg: 10 });
    k.ball(YELLOW, 0.11, [0.7, 0.8, z + 0.08]);
  },

  furn_wardrobe(k) {
    const z = -0.1;
    legs(k, WOOD_DARK, 0.82, 0.24, 0.12, 0.06);
    k.box(WOOD, [1.82, 1.8, 0.68], [0, 0.1, z], { r: 0.04 });
    k.box(WOOD_DARK, [1.92, 0.1, 0.76], [0, 1.87, z], { r: 0.04 });
    k.box(WOOD_DARK, [0.025, 1.68, 0.02], [0, 0.16, z + 0.34], { r: 0 });
    for (const s of SIDES) {
      k.box(WOOD_LIGHT, [0.82, 1.24, 0.05], [s * 0.44, 0.56, z + 0.35], { r: 0.022 });
      k.box(WOOD_LIGHT, [0.82, 0.33, 0.05], [s * 0.44, 0.18, z + 0.35], { r: 0.022 });
      k.ball(YELLOW, 0.035, [s * 0.44, 0.345, z + 0.39], { seg: 10 });
      k.ball(YELLOW, 0.04, [s * 0.1, 1.1, z + 0.4], { seg: 10 });
    }
    k.box('#c9e8f5', [0.52, 1.0, 0.02], [-0.46, 0.68, z + 0.375], { r: 0.008 });
    k.box('#f0fbff', [0.07, 0.75, 0.01], [-0.52, 0.8, z + 0.386], { r: 0, rot: [0, 0, -0.3] });
    k.box(WOOD, [0.52, 1.0, 0.02], [0.46, 0.68, z + 0.375], { r: 0.008 });
    k.box(WOOD_LIGHT, [0.42, 0.9, 0.02], [0.46, 0.73, z + 0.382], { r: 0.008 });
  },

  furn_fridge(k) {
    const body = '#a6ddd0';
    const door = '#c4eee2';
    for (const s of SIDES) k.box(INK, [0.12, 0.06, 0.5], [s * 0.28, 0, 0]);
    k.box(body, [0.82, 1.74, 0.72], [0, 0.04, -0.06], { r: 0.07 });
    k.box(door, [0.8, 1.05, 0.12], [0, 0.08, 0.34], { r: 0.05 });
    k.box(door, [0.8, 0.56, 0.12], [0, 1.18, 0.34], { r: 0.05 });
    k.box('#f7f7f2', [0.05, 0.36, 0.05], [-0.3, 0.7, 0.42], { r: 0.022 });
    k.box('#f7f7f2', [0.05, 0.24, 0.05], [-0.3, 1.27, 0.42], { r: 0.022 });
    k.box(YELLOW, [0.18, 0.2, 0.012], [0.1, 0.78, 0.402], { r: 0, rot: [0, 0, 0.08] });
    k.ball(RED, 0.028, [0.1, 0.97, 0.41], { seg: 8, scale: [1, 1, 0.5] });
    addCatFace(k, [0.17, 1.42, 0.405], 0.085, BLACK_CAT, 0.35);
    k.ball(PINK, 0.035, [-0.08, 1.36, 0.405], { seg: 8, scale: [1, 1, 0.5] });
  },

  furn_plant(k) {
    k.cyl('#c96f48', 0.25, 0.18, 0.34, [0, 0.02, 0]);
    k.cyl('#e08a5e', 0.28, 0.28, 0.09, [0, 0.32, 0]);
    k.cyl('#5e4231', 0.24, 0.24, 0.02, [0, 0.4, 0]);
    k.cyl('#7a9a4e', 0.025, 0.035, 0.5, [0, 0.4, 0], { seg: 8 });
    const greens = ['#4f9e55', '#6fbd63', '#8ad07a'];
    for (let i = 0; i < 13; i++) {
      const tier = i < 6 ? 0 : i < 11 ? 1 : 2;
      const a = i * 2.4;
      const out = [0.24, 0.18, 0.06][tier] ?? 0;
      const y = [0.62, 0.88, 1.1][tier] ?? 0;
      const lift = [0.45, 0.85, 1.3][tier] ?? 0;
      k.within([0, y, 0], [0, a, 0], [1, 1, 1], () => {
        k.ball(greens[(i + tier) % 3] ?? GREEN, 0.2, [out, 0, 0], {
          scale: [1, 0.2, 0.55],
          rot: [0, 0, lift],
          seg: 10,
        });
      });
    }
  },

  // 러그는 캐릭터 발밑 그림자(0.01m)보다 낮게 깐다
  furn_rug_long(k) {
    const stripes = [
      CREAM,
      '#ef8f86',
      CREAM,
      YELLOW,
      CREAM,
      '#7fbfb0',
      CREAM,
      YELLOW,
      CREAM,
      '#ef8f86',
      CREAM,
    ];
    k.box('#c9685f', [2.76, 0.005, 1.88], [0, 0, 0], { r: 0 });
    const w = 2.64 / stripes.length;
    stripes.forEach((c, i) => {
      k.box(c, [w, 0.003, 1.76], [-1.32 + w * (i + 0.5), 0.0055, 0], { r: 0 });
    });
    for (const s of SIDES)
      for (let i = 0; i < 16; i++)
        k.box(CREAM, [0.08, 0.004, 0.05], [s * 1.42, 0, -0.87 + i * 0.116], { r: 0 });
  },

  furn_rug_round(k) {
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      k.cyl(
        i % 2 ? '#ffffff' : PINK,
        0.16,
        0.16,
        0.003,
        [Math.cos(a) * 1.3, 0, Math.sin(a) * 1.3],
        {
          seg: 14,
        },
      );
    }
    k.cyl('#f290a5', 1.32, 1.32, 0.0045, [0, 0, 0], { seg: 48 });
    k.cyl(CREAM, 1.18, 1.18, 0.006, [0, 0, 0], { seg: 48 });
    k.cyl('#ffcbd4', 0.82, 0.82, 0.0075, [0, 0, 0], { seg: 40 });
    k.cyl('#ffffff', 0.32, 0.32, 0.009, [0, 0, 0.16], { seg: 24, scale: [1.15, 1, 0.9] });
    for (const [x, z] of [
      [-0.42, -0.12],
      [-0.16, -0.36],
      [0.16, -0.36],
      [0.42, -0.12],
    ] as const)
      k.cyl('#ffffff', 0.13, 0.13, 0.009, [x, 0, z], { seg: 16 });
  },

  furn_lamp(k) {
    k.cyl(WOOD_DARK, 0.2, 0.24, 0.06, [0, 0, 0]);
    k.cyl(WOOD, 0.03, 0.035, 1.25, [0, 0.05, 0], { seg: 10 });
    k.ball(YELLOW, 0.05, [0, 1.2, 0], { seg: 10 });
    k.cyl('#a89a7c', 0.2, 0.36, 0.42, [0, 1.22, 0], { seg: 24 });
    k.ring('#e9a94f', 0.355, 0.022, [0, 1.235, 0]);
    k.ring('#e9a94f', 0.2, 0.018, [0, 1.635, 0]);
    k.cyl(WOOD_DARK, 0.007, 0.007, 0.22, [0.2, 1.02, 0.12], { seg: 6 });
    k.ball(RED, 0.032, [0.2, 1.01, 0.12], { seg: 8 });
  },

  furn_fishbowl(k) {
    legs(k, WOOD_DARK, 0.3, 0.3, 0.12, 0.045);
    k.box(WOOD, [0.8, 0.4, 0.8], [0, 0.1, 0], { r: 0.035 });
    k.box(WOOD_LIGHT, [0.86, 0.06, 0.86], [0, 0.48, 0], { r: 0.028 });
    k.box(CREAM, [0.62, 0.26, 0.04], [0, 0.17, 0.39], { r: 0.018 });
    k.ball(WOOD_DARK, 0.03, [0, 0.3, 0.42], { seg: 8 });
    // 안쪽 면만 그려서 앞에서 보면 유리처럼 속이 보인다
    const glass = new SphereGeometry(0.34, 24, 16, 0, Math.PI * 2, 0.62);
    glass.scale(-1, 1, 1);
    glass.translate(0, 0.84, 0);
    const water = new Color('#8fd6f2');
    const air = new Color('#dff5fc');
    k.add(glass, (p) => (p.y > 1.0 ? air : water));
    k.cyl('#e8c98a', 0.25, 0.2, 0.05, [0, 0.55, 0]);
    for (const [x, z, c] of [
      [0.12, 0.08, RED],
      [-0.1, 0.12, BLUE],
      [0.02, 0.16, CREAM],
    ] as const)
      k.ball(c, 0.035, [x, 0.61, z], { seg: 7 });
    for (const [x, h] of [
      [-0.17, 0.3],
      [-0.12, 0.2],
    ] as const)
      k.ball(GREEN, h / 2, [x, 0.6 + h / 2, -0.06], { scale: [0.2, 1, 0.3], seg: 8 });
    const fish = (x: number, y: number, z: number, s: number, ry: number) =>
      k.within([x, y, z], [0, ry, 0], [s, s, s], () => {
        k.ball('#ff7a2b', 0.12, [0, 0, 0], { scale: [1.15, 0.85, 0.65] });
        k.cyl('#ffa94d', 0.01, 0.1, 0.13, [-0.17, -0.065, 0], {
          rot: [0, 0, -1.57],
          scale: [1, 1, 0.35],
          seg: 10,
        });
        k.cyl('#ffa94d', 0, 0.05, 0.08, [0, 0.07, 0], { scale: [1, 1, 0.3], seg: 8 });
        for (const sz of SIDES) k.ball(INK, 0.02, [0.09, 0.025, sz * 0.055], { seg: 6 });
      });
    fish(0.05, 0.83, 0.06, 1.1, 0.25);
    fish(-0.08, 0.98, -0.08, 0.65, 2.7);
    k.ring('#f3fcff', 0.2, 0.02, [0, 1.115, 0]);
  },

  furn_tv(k) {
    legs(k, WOOD_DARK, 0.8, 0.24, 0.12, 0.045);
    k.box(WOOD, [1.86, 0.34, 0.68], [0, 0.1, -0.05], { r: 0.04 });
    for (const x of [-0.6, 0.6]) {
      k.box(WOOD_LIGHT, [0.54, 0.22, 0.04], [x, 0.16, 0.28], { r: 0.018 });
      k.ball(YELLOW, 0.028, [x, 0.27, 0.315], { seg: 8 });
    }
    k.box(INK, [0.56, 0.2, 0.02], [0, 0.17, 0.285], { r: 0.008 });
    k.box('#8b8794', [0.4, 0.07, 0.04], [0, 0.18, 0.29]);
    k.box(INK, [0.6, 0.05, 0.3], [0, 0.44, -0.08], { r: 0.02 });
    k.box(INK, [0.14, 0.12, 0.08], [0, 0.46, -0.1]);
    k.box(INK, [1.6, 0.94, 0.1], [0, 0.55, -0.08], { r: 0.045 });
    k.box('#17161c', [1.46, 0.8, 0.01], [0, 0.62, -0.034], { r: 0 });
    k.box('#34323d', [0.05, 0.62, 0.002], [0.45, 0.7, -0.029], { r: 0, rot: [0, 0, -0.5] });
  },

  furn_scratcher(k) {
    k.box('#e9c9a0', [0.84, 0.09, 0.84], [0, 0, 0], { r: 0.04 });
    k.box('#f7a9b8', [0.7, 0.02, 0.7], [0, 0.085, 0], { r: 0.008 });
    // 씅질이가 뒷발로 서서 긁는 높이까지 기둥이 온다
    k.cyl('#c79a5c', 0.12, 0.12, 1.16, [0, 0.1, 0]);
    for (let i = 0; i < 20; i++)
      k.ring(i % 2 ? '#e3bd80' : '#d3a765', 0.115, 0.03, [0, 0.13 + i * 0.057, 0], { seg: 18 });
    k.cyl(PINK, 0.19, 0.19, 0.08, [0, 1.25, 0]);
    k.ball('#fbc3cd', 0.17, [0, 1.33, 0], { scale: [1, 0.4, 1] });
    k.ball(YELLOW, 0.065, [0.29, 0.16, 0.29], { seg: 10 });
    k.ball(RED, 0.075, [-0.27, 0.17, 0.27], { seg: 12 });
  },

  furn_cat_house(k) {
    const dark = '#4b3a57';
    k.box('#b98fd1', [0.95, 0.1, 0.94], [0, 0, 0], { r: 0.04 });
    // 앞이 뚫린 둥근 굴: 바깥 몸통과 어두운 안쪽 면을 따로 둔다
    const shell = archShape(0.45, 0.8, 0.16);
    shell.holes.push(archShape(DOOR.r, DOOR.h, DOOR.r - 0.02));
    k.add(extruded(shell, 0.8, -0.42), '#d9bdea');
    const lining = archShape(DOOR.r, DOOR.h, DOOR.r - 0.02);
    lining.holes.push(archShape(DOOR.r - 0.012, DOOR.h - 0.012, DOOR.r - 0.032));
    k.add(extruded(lining, 0.74, -0.38), dark);
    k.box(dark, [0.8, 0.72, 0.02], [0, 0.08, -0.39], { r: 0 });
    k.add(extruded(archShape(0.45, 0.8, 0.16), 0.03, -0.45), '#d9bdea');
    const trim = archShape(DOOR.r + 0.045, DOOR.h + 0.045, DOOR.r + 0.02);
    trim.holes.push(archShape(DOOR.r - 0.012, DOOR.h - 0.012, DOOR.r - 0.032));
    k.add(extruded(trim, 0.05, 0.36), CREAM);
    k.box(PINK, [0.7, 0.05, 0.8], [0, 0.085, 0.02], { r: 0.02 });
    for (const s of SIDES) {
      k.cyl('#b98fd1', 0, 0.17, 0.24, [s * 0.27, 0.85, 0.24], {
        seg: 4,
        flat: true,
        scale: [1, 1, 0.55],
      });
      k.cyl(PINK, 0, 0.1, 0.15, [s * 0.27, 0.865, 0.29], {
        seg: 4,
        flat: true,
        scale: [1, 1, 0.4],
      });
    }
  },

  furn_cat_tower(k) {
    const soft = '#f3dcc0';
    const post = (x: number, z: number, y0: number, y1: number, r: number) => {
      k.cyl('#c79a5c', r, r, y1 - y0, [x, y0, z], { seg: 14 });
      for (let y = y0 + 0.03; y < y1 - 0.02; y += 0.065)
        k.ring('#e3bd80', r, 0.022, [x, y, z], { seg: 14 });
    };
    const shelf = (r: number, x: number, y: number, z: number) => {
      k.cyl('#c9a07a', r, r, 0.07, [x, y - 0.1, z], { seg: 24 });
      k.cyl(soft, r - 0.03, r - 0.01, 0.045, [x, y - 0.045, z], { seg: 24 });
    };
    k.box('#c9a07a', [0.93, 0.08, 0.93], [0, 0, 0], { r: 0.035 });
    k.box(soft, [0.85, 0.02, 0.85], [0, 0.075, 0], { r: 0.008 });
    post(0, -0.08, 0.09, 1.31, 0.08);
    post(-0.28, 0.2, 0.09, 0.42, 0.055);
    post(0.29, -0.2, 0.09, 0.86, 0.055);
    shelf(0.2, -0.26, 0.52, 0.24);
    shelf(0.2, 0.26, 0.95, -0.2);
    shelf(0.38, 0, 1.4, 0);
    k.ring(PINK, 0.37, 0.04, [0, 1.39, 0], { seg: 28 });
    k.cyl(INK, 0.006, 0.006, 0.36, [0.22, 0.96, 0.27], { seg: 5 });
    k.ball(RED, 0.065, [0.22, 0.93, 0.27], { seg: 12 });
    k.ball(YELLOW, 0.035, [0.22, 0.85, 0.27], { seg: 8 });
    k.ball(BLUE, 0.07, [0.24, 0.165, 0.26], { seg: 12 });
  },

  furn_statue(k) {
    const stone = '#a9adb5';
    const pale = '#c3c7ce';
    const dark = '#80858f';
    k.box(dark, [0.88, 0.12, 0.88], [0, 0, 0], { r: 0.03 });
    k.box(pale, [0.72, 0.34, 0.72], [0, 0.11, 0], { r: 0.03 });
    k.box(dark, [0.8, 0.07, 0.8], [0, 0.44, 0], { r: 0.03 });
    k.box('#e6bd55', [0.42, 0.15, 0.03], [0, 0.2, 0.36], { r: 0.012 });
    k.ball(stone, 0.24, [0, 0.7, -0.08], { scale: [1, 0.95, 1.05], seg: 18 });
    k.ball(stone, 0.18, [0, 0.86, 0.0], { scale: [0.95, 1.35, 0.95], seg: 18 });
    for (const s of SIDES) {
      k.cyl(stone, 0.05, 0.055, 0.34, [s * 0.085, 0.51, 0.15], { seg: 12 });
      k.ball(pale, 0.065, [s * 0.085, 0.54, 0.19], { scale: [1, 0.65, 1.2], seg: 10 });
    }
    k.ring(stone, 0.21, 0.04, [0.06, 0.55, 0.0], { seg: 20 });
    addCatFace(k, [0, 1.17, 0.04], 0.2, {
      fur: stone,
      inner: dark,
      eye: '#e4e7ec',
      nose: dark,
      whisker: '#e4e7ec',
    });
  },

  furn_billboard(k) {
    for (const s of SIDES) {
      k.box(INK, [0.42, 0.07, 0.72], [s * 0.6, 0, 0], { r: 0.03 });
      k.cyl('#6b6577', 0.05, 0.05, 0.7, [s * 0.6, 0.05, -0.02], { seg: 12 });
    }
    k.box('#2b2440', [1.92, 1.24, 0.16], [0, 0.6, 0], { r: 0.06 });
    boardScreen(k, '#4a3558', '#372a5c', 0.083);
    neonFrame(k, '#a98aa6', '#7f97a8', 0.02);
    for (const [x, y, r] of BOARD_STARS) k.shape('#6f6488', starShape(r), [x, y, 0.085]);
  },
};

/** 켜져 있을 때만 보이는 빛나는 면(스탠드 갓, 텔레비전·전광판 화면). 몸통은 꺼진 모습이다 */
const GLOW: Partial<Record<FurnitureId, (k: ShapeKit) => void>> = {
  furn_lamp(k) {
    k.cyl('#fff0ae', 0.203, 0.363, 0.424, [0, 1.219, 0], { seg: 24 });
  },
  furn_tv(k) {
    const screen = new PlaneGeometry(1.46, 0.8, 1, 6);
    screen.translate(0, 1.02, -0.025);
    const low = new Color('#bfeaff');
    const high = new Color('#58aee8');
    k.add(screen, (p) => low.clone().lerp(high, (p.y - 0.62) / 0.8));
    const hill = new Shape().moveTo(-0.73, -0.4).lineTo(0.73, -0.4).lineTo(0.73, -0.22);
    hill.quadraticCurveTo(0.35, 0.05, 0, -0.2).quadraticCurveTo(-0.4, -0.35, -0.73, -0.12);
    k.shape('#7cc75f', hill, [0, 1.02, -0.022]);
    k.ball('#ffe27a', 0.1, [0.5, 1.25, -0.022], { scale: [1, 1, 0.05] });
    addCatFace(k, [-0.12, 0.93, -0.015], 0.2, BLACK_CAT, 0.08);
    k.ball('#7dff8a', 0.012, [0.72, 0.585, -0.028], { seg: 6 });
  },
  furn_billboard(k) {
    boardScreen(k, '#ff6fbf', '#8f4bff', 0.089);
    neonFrame(k, '#ff8fe0', '#a6fbff', 0.024);
    for (const [x, y, r] of BOARD_STARS) k.shape('#fffbd6', starShape(r), [x, y, 0.092]);
  },
};

const PORTRAIT_URL = '/images/seungjil-portrait.webp';
/** 누끼 사진의 가로/세로. 얼굴은 오른쪽 정사각형에 들어 있다 */
export const PORTRAIT_ASPECT = 476 / 384;

export async function loadPortrait(): Promise<Texture<HTMLImageElement>> {
  const texture = await new TextureLoader().loadAsync(PORTRAIT_URL);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/** 어깨가 화면 아래 테두리에서 잘리게 놓고, 얼굴이 가운데 오게 왼쪽으로 민다 */
const boardPhoto = (z: number) =>
  new PlaneGeometry(0.98 * PORTRAIT_ASPECT, 0.98).translate(-0.08, 1.2, z);

/** 네온관에서 바깥으로 번지는 빛: 둥근 네모 띠를 겹쳐 점점 옅어진다 */
function haloGeometry(): BufferGeometry {
  const rings = [
    [0, 0.6],
    [0.08, 0.32],
    [0.2, 0.12],
    [0.38, 0],
  ] as const;
  const corner = 6;
  const around = 4 * (corner + 1);
  const pos: number[] = [];
  const col: number[] = [];
  const index: number[] = [];
  const pink = new Color('#ff5fd0');
  rings.forEach(([r, alpha], ring) => {
    for (let i = 0; i < around; i++) {
      const q = Math.floor(i / (corner + 1));
      const a = ((q + (i % (corner + 1)) / corner) * Math.PI) / 2;
      const sx = q === 0 || q === 3 ? 1 : -1;
      const sy = q < 2 ? 1 : -1;
      pos.push(sx * 0.905 + Math.cos(a) * r, BOARD_Y + sy * 0.565 + Math.sin(a) * r, 0.1);
      col.push(pink.r, pink.g, pink.b, alpha);
      if (ring === 0) continue;
      const next = (i + 1) % around;
      const [o, p] = [ring * around, (ring - 1) * around];
      index.push(p + i, o + i, o + next, p + i, o + next, p + next);
    }
  });
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new Float32BufferAttribute(col, 4));
  g.setIndex(index);
  return g;
}

/** 전광판에만 쓰는 재질. 방마다 하나씩 만들고, 사진이 올 때까지 사진 면은 그리지 않는다 */
export interface BoardLook {
  readonly off: MeshLambertMaterial;
  readonly on: MeshBasicMaterial;
  readonly halo: MeshBasicMaterial;
  setPhoto(texture: Texture): void;
  dispose(): void;
}

export function createBoardLook(): BoardLook {
  const print = { transparent: true, depthWrite: false, visible: false };
  const off = new MeshLambertMaterial({ ...print, color: '#8a86a0' });
  const on = new MeshBasicMaterial(print);
  const halo = new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });
  // 가구를 치울 때 풀리지 않게 하고 방을 떠날 때 dispose로 푼다
  markShared(off, on, halo);
  return {
    off,
    on,
    halo,
    setPhoto(texture) {
      for (const m of [off, on]) {
        m.map = texture;
        m.visible = true;
        m.needsUpdate = true;
      }
    },
    dispose() {
      for (const m of [off, on, halo]) m.dispose();
    },
  };
}

export const BODY_NAME = 'Body';
export const GLOW_NAME = 'Glow';
export const HALO_NAME = 'Halo';

let material: MeshLambertMaterial | null = null;
let glow: MeshBasicMaterial | null = null;

function glowMaterial(): MeshBasicMaterial {
  if (!glow) {
    glow = new MeshBasicMaterial({ vertexColors: true });
    glow.name = 'FurnitureGlow';
    markShared(glow);
  }
  return glow;
}

/** 모든 가구가 같이 쓰는 재질. 공유 표시라 disposeObject가 건너뛴다 */
export function furnitureMaterial(): MeshLambertMaterial {
  if (!material) {
    material = new MeshLambertMaterial({ vertexColors: true });
    material.name = 'FurnitureLambert';
    markShared(material);
  }
  return material;
}

function buildGeometry(id: FurnitureId): BufferGeometry {
  const kit = new ShapeKit();
  BUILD[id](kit);
  return kit.build({ gain: LIT_GAIN });
}

function glowGeometry(id: FurnitureId): BufferGeometry | null {
  const build = GLOW[id];
  if (!build) return null;
  const kit = new ShapeKit();
  build(kit);
  return kit.build({ bake: true });
}

function assemble(id: FurnitureId, body: Material, lit: Material, board: BoardLook): Group {
  const group = new Group();
  group.name = id;
  const base = new Mesh(buildGeometry(id), body);
  base.name = BODY_NAME;
  group.add(base);
  const geometry = glowGeometry(id);
  if (!geometry) return group;
  const shine = new Mesh(geometry, lit);
  shine.name = GLOW_NAME;
  group.add(shine);
  if (id === 'furn_billboard') {
    base.add(new Mesh(boardPhoto(0.086), board.off));
    const halo = new Mesh(haloGeometry(), board.halo);
    halo.name = HALO_NAME;
    shine.add(new Mesh(boardPhoto(0.095), board.on), halo);
  }
  return group;
}

/** 원점 = 차지하는 칸의 바닥 가운데, 앞 = +z. 모르는 id면 빈 그룹. 해제는 disposeObject */
export function createFurnitureModel(id: string, board: BoardLook): Group {
  const def = furnitureDef(id);
  return def ? assemble(def.id, furnitureMaterial(), glowMaterial(), board) : new Group();
}

const THUMB_SIZE = 128;
const THUMB_FOV = 24;

async function renderThumbnails(): Promise<Map<string, string>> {
  const portrait = await loadPortrait().catch(() => null);
  const out = new Map<string, string>();
  const canvas = document.createElement('canvas');
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
  const scene = new Scene();
  // 공유 재질을 쓰면 버려질 렌더러가 재질의 dispose 리스너로 남는다
  const own = furnitureMaterial().clone();
  const ownGlow = glowMaterial().clone();
  const board = createBoardLook();
  // 투명한 그림 위에서는 번지는 빛이 얼룩으로 남는다
  board.halo.visible = false;
  if (portrait) board.setPhoto(portrait);
  try {
    renderer.setPixelRatio(1);
    renderer.setSize(THUMB_SIZE, THUMB_SIZE, false);
    renderer.setClearColor(0x000000, 0);
    const camera = new PerspectiveCamera(THUMB_FOV, 1, 0.1, 60);
    for (const { id, solid } of FURNITURE) {
      const model = assemble(id, own, ownGlow, board);
      const sphere = (model.children[0] as Mesh).geometry.boundingSphere ?? new Sphere();
      const { center, radius } = sphere;
      const pitch = solid ? 0.42 : 0.95;
      const dist = (radius * 1.06) / Math.sin((THUMB_FOV * Math.PI) / 360);
      camera.position.set(
        center.x + Math.sin(0.55) * Math.cos(pitch) * dist,
        center.y + Math.sin(pitch) * dist,
        center.z + Math.cos(0.55) * Math.cos(pitch) * dist,
      );
      camera.lookAt(center);
      scene.add(model);
      withStandaloneLight(STUDIO_MOOD, () => renderer.render(scene, camera));
      out.set(id, canvas.toDataURL('image/webp', 0.9));
      scene.remove(model);
      model.traverse((o) => o instanceof Mesh && o.geometry.dispose());
    }
  } finally {
    own.dispose();
    ownGlow.dispose();
    board.dispose();
    portrait?.dispose();
    disposeObject(scene);
    renderer.dispose();
    renderer.forceContextLoss();
  }
  return out;
}

let thumbnails: Promise<ReadonlyMap<string, string>> | null = null;

/** 상점·가방에 쓰는 가구 그림(투명 배경 data URL). 한 번만 그리고, WebGL을 못 쓰면 빈 맵 */
export function furnitureThumbnails(): Promise<ReadonlyMap<string, string>> {
  thumbnails ??= Promise.resolve()
    .then(renderThumbnails)
    .catch(() => new Map<string, string>());
  return thumbnails;
}
