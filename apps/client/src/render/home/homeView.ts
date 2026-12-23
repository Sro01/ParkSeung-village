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
  RingGeometry,
  Vector3,
  type MeshLambertMaterial,
  type Raycaster,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  furnitureCenter,
  furnitureDef,
  furnitureSize,
  MYROOM_DOORWAY,
  type MapDef,
  type PlacedFurniture,
} from '@psv/shared';
import { disposeObject } from '../dispose';
import type { Engine } from '../engine';
import type { MapView } from '../sandbox/mapBuilder';
import { createPropFader } from '../sandbox/propFader';
import { createFurnitureModel, furnitureMaterial } from './furnitureModels';
import { addCatFace, BLACK_CAT, ShapeKit } from './shapeKit';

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
}

const BACKGROUND = '#bcd5dd';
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

interface Room {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

// ---------- 방 껍데기 ----------

function wallBase(k: ShapeKit, length: number): void {
  const stripes = Math.round(length / 0.5);
  const w = length / stripes;
  for (let i = 0; i < stripes; i++) {
    const g = new PlaneGeometry(w, WALL_H - RAIL_Y);
    g.translate(-length / 2 + w * (i + 0.5), (WALL_H + RAIL_Y) / 2, 0);
    k.add(g, i % 2 ? '#ffe3d6' : '#ffd9cb');
  }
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

function addWindow(k: ShapeKit): void {
  const W = 2.3;
  const y0 = 1.05;
  const H = 1.2;
  const sky = new PlaneGeometry(W, H, 1, 4);
  sky.translate(0, y0 + H / 2, 0.004);
  const low = new Color('#e4f7ff');
  const high = new Color('#7fc8f5');
  k.add(sky, (p) => low.clone().lerp(high, (p.y - y0) / H));
  const disc = (color: string, r: number, x: number, y: number, z: number, sy = 1) =>
    k.cyl(color, r, r, 0.004, [x, y, z], { rot: [Math.PI / 2, 0, 0], scale: [1, 1, sy], seg: 24 });
  for (const [x, y, r] of [
    [-0.5, 1.88, 0.13],
    [-0.34, 1.93, 0.16],
    [-0.18, 1.87, 0.12],
    [0.42, 1.68, 0.1],
    [0.55, 1.72, 0.13],
    [0.68, 1.67, 0.09],
  ] as const)
    disc('#ffffff', r, x, y, 0.008);
  k.box('#8fd07a', [W, 0.2, 0.01], [0, y0, 0.008], { r: 0 });
  for (const [x, r] of [
    [-0.7, 0.2],
    [-0.1, 0.16],
    [0.5, 0.22],
  ] as const)
    k.ball('#74bd64', r, [x, y0 + 0.2, 0.012], { scale: [1.4, 0.7, 0.03] });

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

function addPicture(k: ShapeKit, x: number): void {
  k.box('#a86a3d', [0.74, 0.74, 0.05], [x, 1.35, 0.025], { r: 0.02 });
  k.box('#fff6dd', [0.62, 0.62, 0.02], [x, 1.41, 0.045], { r: 0 });
  k.box('#a8dcc9', [0.52, 0.52, 0.02], [x, 1.46, 0.05], { r: 0 });
  addCatFace(k, [x, 1.66, 0.065], 0.16, BLACK_CAT, 0.12);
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

function floorKit({ x0, z0, x1, z1 }: Room): ShapeKit {
  const k = new ShapeKit();
  const flat = (color: string, ax: number, az: number, bx: number, bz: number, y: number) => {
    const g = new PlaneGeometry(bx - ax, bz - az);
    g.rotateX(-Math.PI / 2);
    g.translate((ax + bx) / 2, y, (az + bz) / 2);
    k.add(g, color);
  };
  flat('#b57d4b', x0, z0, x1, z1, -0.006);
  const tones = ['#e3b27c', '#dba870', '#e8bb88', '#d9a56c'];
  const row = 0.25;
  const gap = 0.007;
  for (let r = 0; z0 + r * row < z1 - 0.01; r++) {
    const z = z0 + r * row;
    let x = x0 - ((r * 0.83) % 2.2);
    for (let i = 0; x < x1; i++) {
      const next = x + 2.2;
      const a = Math.max(x0, x);
      const b = Math.min(x1, next);
      if (b - a > gap * 2)
        flat(tones[(r * 5 + i * 3) % 4] ?? '#e3b27c', a + gap, z + gap, b - gap, z + row - gap, 0);
      x = next;
    }
  }
  // 바닥판 둘레: 벽이 사라져도 방이 떠 보이지 않게 두꺼운 테두리를 남긴다
  const t = 0.18;
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  for (const z of [z0 - t / 2, z1 + t / 2])
    k.box('#8a5b3b', [x1 - x0 + t * 2, 0.34, t], [cx, -0.33, z], { r: 0.012 });
  for (const x of [x0 - t / 2, x1 + t / 2])
    k.box('#8a5b3b', [t, 0.34, z1 - z0], [x, -0.33, cz], { r: 0.012 });
  k.box('#a4bfc9', [x1 - x0 + 1.1, 0.01, z1 - z0 + 1.1], [cx, -0.34, cz], { r: 0 });
  // 문 앞 깔개
  flat('#7f9c86', 5.35, 8.3, 6.65, 8.92, 0.002);
  flat('#b9d2b4', 5.42, 8.37, 6.58, 8.85, 0.0035);
  return k;
}

/** 벽면 표시(안쪽 법선 x·z, 안쪽이 되는 값)를 버텍스마다 단다 */
function markWall(g: BufferGeometry, nx: number, nz: number, min: number): BufferGeometry {
  const n = g.getAttribute('position').count;
  const wall = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) wall.set([nx, nz, min], i * 3);
  g.setAttribute('wall', new BufferAttribute(wall, 3));
  g.deleteAttribute('normal');
  return g;
}

function buildShell(room: Room): Mesh {
  const { x0, z0, x1, z1 } = room;
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const w = x1 - x0;
  const d = z1 - z0;
  const wall = (
    length: number,
    at: readonly [number, number],
    rotY: number,
    tone: number,
    extra?: (k: ShapeKit) => void,
  ) => {
    const k = new ShapeKit();
    wallBase(k, length);
    extra?.(k);
    const g = k.build({ bake: true, gain: tone });
    g.rotateY(rotY).translate(at[0], 0, at[1]);
    const nx = Math.round(Math.sin(rotY));
    const nz = Math.round(Math.cos(rotY));
    return markWall(g, nx, nz, nx * at[0] + nz * at[1]);
  };
  const parts = [
    markWall(floorKit(room).build({ bake: true }), 0, 0, -1),
    wall(w, [cx, z0], 0, 1.06, (k) => {
      addWindow(k);
      addPicture(k, 3.1);
    }),
    wall(w, [cx, z1], Math.PI, 1.0, addDoor),
    wall(d, [x0, cz], Math.PI / 2, 0.98),
    wall(d, [x1, cz], -Math.PI / 2, 0.94),
  ];
  const geometry = mergeGeometries(parts);
  for (const p of parts) p.dispose();

  const material = new MeshBasicMaterial({ vertexColors: true, fog: false });
  // 카메라가 벽 바깥이면 벽에 달린 창·문까지 통째로 접는다(면 방향만으로는 액자 옆면·커튼이 남는다)
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 wall;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        if (dot(wall.xy, cameraPosition.xz) < wall.z) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);`,
      );
  };
  const mesh = new Mesh(geometry, material);
  mesh.name = 'HomeShell';
  return mesh;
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
}

function setMaterial(piece: Piece, material: MeshLambertMaterial): void {
  for (const child of piece.model.children) if (child instanceof Mesh) child.material = material;
}

function show(piece: Piece, item: PlacedFurniture, lift = 0): void {
  const c = furnitureCenter(item);
  piece.shown = item;
  piece.model.position.set(c.x, lift, c.z);
  piece.model.rotation.y = (item.rot * Math.PI) / 2;
}

/** 마이룸 하나. 텍스처·glb 없이 만들어 받을 파일이 없다 */
export function buildHome(_engine: Engine, map: MapDef): Promise<HomeView> {
  const room: Room = { x0: 1, z0: 1, x1: map.widthCells - 1, z1: map.depthCells - 1 };
  const root = new Group();
  root.name = `Map_${map.id}`;
  const portal = buildPortalMarker(map);
  const grid = buildGrid(room);
  const furniture = new Group();
  furniture.name = 'Furniture';
  root.add(buildShell(room), grid, furniture, portal.group);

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
  let selected: string | null = null;
  let previewing: { id: string; ok: boolean } | null = null;
  let clock = 0;
  let disposed = false;

  const add = (item: PlacedFurniture, home: PlacedFurniture | null): Piece | null => {
    const def = furnitureDef(item.id);
    if (!def) return null;
    const model = createFurnitureModel(item.id);
    const height = new Box3().setFromObject(model).max.y;
    const piece: Piece = { model, height, solid: def.solid, home, shown: item };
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
    background: new Color(BACKGROUND),
    fog: new Fog(BACKGROUND, 90, 260),
    setDecorations() {},
    decoration: () => undefined,
    fader,
    setPortalVisible(visible) {
      portal.group.visible = visible;
    },
    update(dtMs) {
      clock += dtMs;
      const k = 0.8 + 0.2 * Math.sin(clock / 400);
      portal.material.opacity = k;
      outline.material.opacity = k;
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
    },
    select(id) {
      selected = id;
      refreshOutline();
    },
    setGrid(visible) {
      grid.visible = visible;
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
      pieces.clear();
    },
  });
}
