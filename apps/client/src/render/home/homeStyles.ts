import { CircleGeometry, Color, PlaneGeometry, Shape, type BufferGeometry } from 'three';
import {
  DEFAULT_HOME_STYLE,
  homeStyleDef,
  type HomeStyleId,
  type HomeStyleSlot,
} from '@psv/shared';
import { loadPortrait } from './furnitureModels';
import { ShapeKit } from './shapeKit';

/** 벽은 x·y, 바닥은 x·z 범위 */
export interface Area {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

type Mark = (
  color: string,
  r: number,
  x: number,
  y: number,
  o?: { sx?: number; sy?: number; rot?: number; layer?: number },
) => void;

type WallId = Extract<HomeStyleId, `wall_${string}`>;
type FloorId = Extract<HomeStyleId, `floor_${string}`>;

/** 같은 입력이면 늘 같은 0~1 값(무늬가 볼 때마다 바뀌지 않게) */
function noise(n: number): number {
  const v = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return v - Math.floor(v);
}

// ---------- 벽지: 벽 앞(+z)을 보는 평면 ----------

const WALL_LAYER = 0.003;

function rectOn(k: ShapeKit, color: string, x0: number, y0: number, x1: number, y1: number, z = 0) {
  const g = new PlaneGeometry(x1 - x0, y1 - y0);
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, z);
  k.add(g, color);
}

const markOn =
  (k: ShapeKit): Mark =>
  (color, r, x, y, { sx = 1, sy = 1, rot = 0, layer = 1 } = {}) => {
    const g = new CircleGeometry(r, 14);
    g.scale(sx, sy, 1)
      .rotateZ(rot)
      .translate(x, y, layer * WALL_LAYER);
    k.add(g, color);
  };

/** 엇갈린 격자의 자리들. 가장자리에서 margin만큼 떨어진 곳만 */
function staggered(a: Area, step: number, margin: number): { x: number; y: number; n: number }[] {
  const out: { x: number; y: number; n: number }[] = [];
  const cols = Math.max(1, Math.round((a.x1 - a.x0) / step));
  const rows = Math.max(1, Math.round((a.y1 - a.y0) / step));
  const dx = (a.x1 - a.x0) / cols;
  const dy = (a.y1 - a.y0) / rows;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const x = a.x0 + dx * (c + (r % 2 ? 0.75 : 0.25));
      const y = a.y0 + dy * (r + 0.5);
      if (x - margin > a.x0 && x + margin < a.x1) out.push({ x, y, n: r * cols + c });
    }
  return out;
}

function starShape(r: number, points: number, inner: number): Shape {
  const s = new Shape();
  for (let i = 0; i < points * 2; i++) {
    const a = (i / (points * 2)) * Math.PI * 2 + Math.PI / 2;
    const d = i % 2 ? r * inner : r;
    if (i === 0) s.moveTo(Math.cos(a) * d, Math.sin(a) * d);
    else s.lineTo(Math.cos(a) * d, Math.sin(a) * d);
  }
  return s;
}

const NIGHT = '#3a4680';

const WALLS: Record<WallId, (k: ShapeKit, a: Area) => void> = {
  wall_pink(k, a) {
    const stripes = Math.round((a.x1 - a.x0) / 0.5);
    const w = (a.x1 - a.x0) / stripes;
    for (let i = 0; i < stripes; i++)
      rectOn(k, i % 2 ? '#ffe3d6' : '#ffd9cb', a.x0 + w * i, a.y0, a.x0 + w * (i + 1), a.y1);
  },
  wall_cream(k, a) {
    rectOn(k, '#fff3d6', a.x0, a.y0, a.x1, a.y1);
    const n = Math.round((a.x1 - a.x0) / 0.5);
    const w = (a.x1 - a.x0) / n;
    for (let i = 0; i < n; i++) {
      const x = a.x0 + w * (i + 0.5);
      for (const [dx, t] of [
        [0, 0.022],
        [0.055, 0.008],
        [-0.055, 0.008],
      ] as const)
        rectOn(k, '#ecd3a0', x + dx - t, a.y0, x + dx + t, a.y1, WALL_LAYER);
    }
  },
  wall_mint(k, a) {
    rectOn(k, '#bfeadb', a.x0, a.y0, a.x1, a.y1);
    const mark = markOn(k);
    for (const { x, y } of staggered(a, 0.4, 0.07)) mark('#f6fffb', 0.065, x, y);
  },
  wall_paw(k, a) {
    rectOn(k, '#e9def8', a.x0, a.y0, a.x1, a.y1);
    const mark = markOn(k);
    for (const { x, y, n } of staggered(a, 0.6, 0.18)) {
      const color = n % 2 ? '#ffffff' : '#bda2e6';
      const turn = n % 2 ? 0.35 : -0.35;
      const c = Math.cos(turn);
      const s = Math.sin(turn);
      const put = (r: number, px: number, py: number, sx: number, sy: number) =>
        mark(color, r, x + px * c - py * s, y + px * s + py * c, { sx, sy, rot: turn });
      put(0.09, 0, -0.045, 1.15, 0.85);
      for (const [px, py] of [
        [-0.125, 0.045],
        [-0.045, 0.105],
        [0.045, 0.105],
        [0.125, 0.045],
      ] as const)
        put(0.036, px, py, 0.9, 1.2);
    }
  },
  wall_night(k, a) {
    rectOn(k, NIGHT, a.x0, a.y0, a.x1, a.y1);
    const mark = markOn(k);
    for (const { x, y, n } of staggered(a, 0.46, 0.15)) {
      const jx = x + (noise(n) - 0.5) * 0.12;
      const jy = y + (noise(n + 50) - 0.5) * 0.12;
      if (n % 11 === 3) {
        mark('#ffe48a', 0.13, jx, jy);
        mark(NIGHT, 0.115, jx + 0.06, jy + 0.035, { layer: 2 });
      } else if (n % 2) {
        k.shape(
          '#ffe48a',
          starShape(0.075, 5, 0.48),
          [jx, jy, WALL_LAYER],
          [0, 0, (noise(n + 9) - 0.5) * 0.7],
        );
      } else mark('#dfe6ff', 0.02 + noise(n + 3) * 0.012, jx, jy);
    }
  },
};

// ---------- 바닥: 위(+y)를 보는 평면. 문 앞 깔개(0.002m)보다 낮게 ----------

const FLOOR_LAYER = 0.0007;

function flat(
  k: ShapeKit,
  color: string,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  y: number,
): void {
  const g = new PlaneGeometry(x1 - x0, z1 - z0);
  g.rotateX(-Math.PI / 2);
  g.translate((x0 + x1) / 2, y, (z0 + z1) / 2);
  k.add(g, color);
}

function planks(k: ShapeKit, a: Area, seam: string, tones: readonly string[]): void {
  flat(k, seam, a.x0, a.y0, a.x1, a.y1, -0.006);
  const row = 0.25;
  const gap = 0.007;
  for (let r = 0; a.y0 + r * row < a.y1 - 0.01; r++) {
    const z = a.y0 + r * row;
    let x = a.x0 - ((r * 0.83) % 2.2);
    for (let i = 0; x < a.x1; i++) {
      const next = x + 2.2;
      const from = Math.max(a.x0, x);
      const to = Math.min(a.x1, next);
      const tone = tones[(r * 5 + i * 3) % tones.length] ?? seam;
      if (to - from > gap * 2) flat(k, tone, from + gap, z + gap, to - gap, z + row - gap, 0);
      x = next;
    }
  }
}

const FLOORS: Record<FloorId, (k: ShapeKit, a: Area) => void> = {
  floor_wood: (k, a) => planks(k, a, '#b57d4b', ['#e3b27c', '#dba870', '#e8bb88', '#d9a56c']),
  floor_dark: (k, a) => planks(k, a, '#5a3826', ['#8d5d40', '#835439', '#976747', '#7c4f36']),
  floor_check(k, a) {
    flat(k, '#d8cdbd', a.x0, a.y0, a.x1, a.y1, -0.006);
    const s = 0.5;
    const gap = 0.006;
    for (let r = 0; a.y0 + r * s < a.y1 - 0.01; r++)
      for (let c = 0; a.x0 + c * s < a.x1 - 0.01; c++) {
        const x = a.x0 + c * s;
        const z = a.y0 + r * s;
        flat(k, (r + c) % 2 ? '#a5d3dc' : '#fff8ea', x + gap, z + gap, x + s - gap, z + s - gap, 0);
      }
  },
  floor_grass(k, a) {
    flat(k, '#8ccb66', a.x0, a.y0, a.x1, a.y1, 0);
    const w = a.x1 - a.x0;
    const d = a.y1 - a.y0;
    const spot = (n: number, margin: number) => ({
      x: a.x0 + margin + noise(n) * (w - margin * 2),
      z: a.y0 + margin + noise(n + 500) * (d - margin * 2),
    });
    const disc = (color: string, r: number, x: number, z: number, layer: number) => {
      const g = new CircleGeometry(r, r > 0.2 ? 32 : 10);
      g.rotateX(-Math.PI / 2).translate(x, layer * FLOOR_LAYER, z);
      k.add(g, color);
    };
    const count = (perSquare: number) => Math.ceil(w * d * perSquare);
    for (let i = 0; i < count(0.3); i++) {
      const r = Math.min(0.75, w / 4) * (0.6 + noise(i + 900) * 0.4);
      const { x, z } = spot(i + 100, r);
      disc('#97d470', r, x, z, 1);
    }
    const blade = new Shape().moveTo(-0.022, 0).lineTo(0.022, 0).lineTo(0, 0.13);
    for (let i = 0; i < count(2.2); i++) {
      const { x, z } = spot(i + 200, 0.13);
      for (const lean of [-0.55, 0, 0.55])
        k.shape(
          i % 3 ? '#6db352' : '#5fa648',
          blade,
          [x, 2 * FLOOR_LAYER, z],
          [-Math.PI / 2, 0, lean],
        );
    }
    const petals = ['#ffffff', '#ffd9e4', '#fff1a6'];
    for (let i = 0; i < count(0.6); i++) {
      const { x, z } = spot(i + 1300, 0.12);
      for (let p = 0; p < 5; p++) {
        const t = (p / 5) * Math.PI * 2;
        disc(
          petals[i % 3] ?? '#ffffff',
          0.032,
          x + Math.cos(t) * 0.042,
          z + Math.sin(t) * 0.042,
          2.4,
        );
      }
      disc('#ffc93f', 0.026, x, z, 2.8);
    }
  },
};

/** 그 자리에 쓸 수 있는 id. 모르거나 자리가 다르면 기본 */
export function styleIdFor(slot: HomeStyleSlot, id: string): HomeStyleId {
  const def = homeStyleDef(id);
  return def?.slot === slot ? def.id : (DEFAULT_HOME_STYLE[slot] as HomeStyleId);
}

/** 벽지 무늬를 벽 한 면에 바른다(벽 앞 = +z) */
export function addWallpaper(k: ShapeKit, id: string, area: Area): void {
  WALLS[styleIdFor('wall', id) as WallId](k, area);
}

/** 방바닥 전체(Area의 y는 맵의 z) */
export function addFloor(k: ShapeKit, id: string, area: Area): void {
  FLOORS[styleIdFor('floor', id) as FloorId](k, area);
}

/** 벽에 거는 액자의 색(방과 가구점 그림이 함께 쓴다) */
export const FRAME_COLORS = { wood: '#a86a3d', mat: '#fff6dd', back: '#aeddcf' } as const;

// ---------- 가구점 미리보기 ----------

const SWATCH_PX = 96;
// 크게 그려 줄이면 삼각형 이음매를 덮는 선이 작은 무늬를 뭉개지 않는다
const PAINT_PX = SWATCH_PX * 4;
const swatches = new Map<string, string>();

/** 실제 무늬의 삼각형을 그대로 2D 캔버스에 칠한다(WebGL 컨텍스트를 하나 더 열지 않으려고) */
function paint(g: BufferGeometry, ctx: CanvasRenderingContext2D, isWall: boolean, size: number) {
  const pos = g.getAttribute('position');
  const col = g.getAttribute('color');
  const c = new Color();
  const k = PAINT_PX / size;
  ctx.lineWidth = 1.2;
  for (let i = 0; i < pos.count; i += 3) {
    ctx.fillStyle = ctx.strokeStyle = c.setRGB(col.getX(i), col.getY(i), col.getZ(i)).getStyle();
    ctx.beginPath();
    for (let j = i; j < i + 3; j++)
      ctx.lineTo(pos.getX(j) * k, isWall ? PAINT_PX - pos.getY(j) * k : pos.getZ(j) * k);
    ctx.closePath();
    ctx.fill();
    // 맞닿은 삼각형 사이로 배경이 비치지 않게
    ctx.stroke();
  }
}

/** 벽지·바닥 무늬의 작은 그림(data URL). 한 번 만들면 기억한다. 모르는 id거나 캔버스를 못 쓰면 '' */
export function styleSwatch(id: string): string {
  const made = swatches.get(id);
  if (made !== undefined) return made;
  const def = homeStyleDef(id);
  if (!def || def.slot === 'frame') return '';
  const big = document.createElement('canvas');
  const small = document.createElement('canvas');
  big.width = big.height = PAINT_PX;
  small.width = small.height = SWATCH_PX;
  const ctx = big.getContext('2d');
  const out = small.getContext('2d');
  if (!ctx || !out) return '';
  const size = def.slot === 'wall' ? 1.8 : 2;
  const area = { x0: 0, y0: 0, x1: size, y1: size };
  const k = new ShapeKit();
  if (def.slot === 'wall') addWallpaper(k, id, area);
  else addFloor(k, id, area);
  const g = k.build();
  paint(g, ctx, def.slot === 'wall', size);
  g.dispose();
  out.imageSmoothingQuality = 'high';
  out.drawImage(big, 0, 0, SWATCH_PX, SWATCH_PX);
  const url = small.toDataURL('image/png');
  swatches.set(id, url);
  return url;
}

/** 가구점에 보일 액자 그림(data URL). 캔버스를 못 쓰면 '' */
export async function frameSwatch(): Promise<string> {
  const made = swatches.get('frame_seungjil');
  if (made !== undefined) return made;
  const texture = await loadPortrait();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SWATCH_PX;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const square = (color: string, inset: number) => {
    ctx.fillStyle = color;
    ctx.fillRect(inset, inset, SWATCH_PX - inset * 2, SWATCH_PX - inset * 2);
  };
  square(FRAME_COLORS.wood, 2);
  square(FRAME_COLORS.mat, 8);
  square(FRAME_COLORS.back, 13);
  // 얼굴은 사진의 오른쪽 정사각형에 있다
  const { image } = texture;
  const side = SWATCH_PX - 26;
  ctx.drawImage(
    image,
    image.width - image.height,
    0,
    image.height,
    image.height,
    13,
    13,
    side,
    side,
  );
  texture.dispose();
  const url = canvas.toDataURL('image/png');
  swatches.set('frame_seungjil', url);
  return url;
}
