import {
  groundHeight,
  type MapDef,
  type MapProp,
  type MapScenery,
  type MinigameId,
  type PropKind,
  type Surface,
  type SurfaceKind,
  type Vec2,
} from '@psv/shared';
import { PROP_FADES } from './propFades';

/** 같은 kind가 이만큼 이상이면 InstancedMesh 한 개로, 아니면 정적 병합 메시에 넣는다 */
export const INSTANCE_MIN_COUNT = 8;
/** 포털(맵 이동) 표지판: 반전 전에는 숨기므로 병합하지 않는다 */
export const PORTAL_PROP_KINDS: ReadonlySet<PropKind> = new Set<PropKind>([
  'sign_dong101',
  'sign_parkseung',
]);

const EPS = 1e-6;

export interface GroundRect {
  kind: SurfaceKind;
  min: Vec2;
  max: Vec2;
}

function uniqueSorted(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.filter((v, i) => i === 0 || v - (sorted[i - 1] ?? v) > EPS);
}

/**
 * 겹쳐 칠한 지면 사각형(뒤가 위)을 겹치지 않는 사각형으로 편다. 같은 높이에 겹친 면이 깜빡이지 않게 하려는 것.
 * extraX/extraZ는 높이가 꺾이는 선처럼 반드시 잘라야 하는 좌표.
 */
export function flattenSurfaces(
  surfaces: readonly Surface[],
  extraX: readonly number[] = [],
  extraZ: readonly number[] = [],
): GroundRect[] {
  if (surfaces.length === 0) return [];
  const minX = Math.min(...surfaces.map((s) => s.min.x));
  const maxX = Math.max(...surfaces.map((s) => s.max.x));
  const minZ = Math.min(...surfaces.map((s) => s.min.z));
  const maxZ = Math.max(...surfaces.map((s) => s.max.z));
  const inside = (v: number, lo: number, hi: number) => v > lo + EPS && v < hi - EPS;
  const xs = uniqueSorted([
    ...surfaces.flatMap((s) => [s.min.x, s.max.x]),
    ...extraX.filter((x) => inside(x, minX, maxX)),
  ]);
  const zs = uniqueSorted([
    ...surfaces.flatMap((s) => [s.min.z, s.max.z]),
    ...extraZ.filter((z) => inside(z, minZ, maxZ)),
  ]);

  const kindOf = (x: number, z: number): SurfaceKind | null => {
    for (let i = surfaces.length - 1; i >= 0; i--) {
      const s = surfaces[i];
      if (s && x > s.min.x && x < s.max.x && z > s.min.z && z < s.max.z) return s.kind;
    }
    return null;
  };

  const isBreak = (v: number, list: readonly number[]) => list.some((b) => Math.abs(b - v) < EPS);

  // 줄마다 같은 종류의 연속 칸을 묶고, 위 줄과 x 범위·종류가 같으면 세로로 이어 붙인다(꺾이는 선은 넘지 않음)
  const done: GroundRect[] = [];
  let open: GroundRect[] = [];
  for (let j = 0; j + 1 < zs.length; j++) {
    const z0 = zs[j] ?? 0;
    const z1 = zs[j + 1] ?? 0;
    const row: GroundRect[] = [];
    for (let i = 0; i + 1 < xs.length; i++) {
      const x0 = xs[i] ?? 0;
      const x1 = xs[i + 1] ?? 0;
      const kind = kindOf((x0 + x1) / 2, (z0 + z1) / 2);
      if (!kind) continue;
      const last = row.at(-1);
      if (last && last.kind === kind && Math.abs(last.max.x - x0) < EPS && !isBreak(x0, extraX))
        last.max.x = x1;
      else row.push({ kind, min: { x: x0, z: z0 }, max: { x: x1, z: z1 } });
    }
    const next: GroundRect[] = [];
    const joinable = !isBreak(z0, extraZ);
    for (const r of row) {
      const above =
        joinable &&
        open.find(
          (o) =>
            o.kind === r.kind &&
            Math.abs(o.min.x - r.min.x) < EPS &&
            Math.abs(o.max.x - r.max.x) < EPS &&
            Math.abs(o.max.z - r.min.z) < EPS,
        );
      if (above) {
        above.max.z = r.max.z;
        next.push(above);
      } else next.push(r);
    }
    for (const o of open) if (!next.includes(o)) done.push(o);
    open = next;
  }
  return [...done, ...open];
}

export interface GroundQuad extends GroundRect {
  /** 이 사각형 안에서 높이가 평면이라 꼭짓점 높이로 그대로 칠할 수 있다 */
  heightAt(x: number, z: number): number;
}

/** 맵 가장자리 한 토막: a→b 선분의 지면 높이(topA, topB)에서 바깥 바닥까지 내려가는 벽 */
export interface GroundSkirt {
  a: Vec2;
  b: Vec2;
  topA: number;
  topB: number;
}

export interface GroundPlan {
  quads: GroundQuad[];
  skirts: GroundSkirt[];
}

/** 높이가 꺾이는 선(계단 아래·위 끝). 축이 x·z에 나란하지 않으면 1m 간격으로 잘라 근사한다 */
function heightBreaks(map: MapScenery): { xs: number[]; zs: number[] } {
  if (map.heightAt === undefined || map.heightAt === 'flat') return { xs: [], zs: [] };
  const { from, to } = map.heightAt.stairs;
  if (Math.abs(from.x - to.x) < EPS) return { xs: [], zs: [from.z, to.z] };
  if (Math.abs(from.z - to.z) < EPS) return { xs: [from.x, to.x], zs: [] };
  const w = map.widthCells * map.cellSize;
  const d = map.depthCells * map.cellSize;
  return {
    xs: Array.from({ length: Math.ceil(w) + 1 }, (_, i) => i),
    zs: Array.from({ length: Math.ceil(d) + 1 }, (_, i) => i),
  };
}

export function groundPlan(map: MapScenery): GroundPlan {
  const breaks = heightBreaks(map);
  const heightAt = (x: number, z: number) => groundHeight(map, { x, z });
  const quads: GroundQuad[] = flattenSurfaces(map.surfaces, breaks.xs, breaks.zs).map((r) => ({
    ...r,
    heightAt,
  }));

  const w = map.widthCells * map.cellSize;
  const d = map.depthCells * map.cellSize;
  const xs = uniqueSorted([0, w, ...breaks.xs.filter((x) => x > 0 && x < w)]);
  const zs = uniqueSorted([0, d, ...breaks.zs.filter((z) => z > 0 && z < d)]);
  const skirts: GroundSkirt[] = [];
  const edge = (a: Vec2, b: Vec2) =>
    skirts.push({ a, b, topA: heightAt(a.x, a.z), topB: heightAt(b.x, b.z) });
  for (let i = 0; i + 1 < xs.length; i++) {
    const x0 = xs[i] ?? 0;
    const x1 = xs[i + 1] ?? 0;
    edge({ x: x0, z: 0 }, { x: x1, z: 0 });
    edge({ x: x1, z: d }, { x: x0, z: d });
  }
  for (let j = 0; j + 1 < zs.length; j++) {
    const z0 = zs[j] ?? 0;
    const z1 = zs[j + 1] ?? 0;
    edge({ x: w, z: z0 }, { x: w, z: z1 });
    edge({ x: 0, z: z1 }, { x: 0, z: z0 });
  }
  return { quads, skirts };
}

const CENTER_LINE_WIDTH = 0.22;

/** 도로 사각형마다 긴 축을 따라 가운데 노란 선 */
export function roadCenterLines(surfaces: readonly Surface[]): { min: Vec2; max: Vec2 }[] {
  return surfaces
    .filter((s) => s.kind === 'road')
    .map((s) => {
      const half = CENTER_LINE_WIDTH / 2;
      if (s.max.x - s.min.x >= s.max.z - s.min.z) {
        const z = (s.min.z + s.max.z) / 2;
        return { min: { x: s.min.x, z: z - half }, max: { x: s.max.x, z: z + half } };
      }
      const x = (s.min.x + s.max.x) / 2;
      return { min: { x: x - half, z: s.min.z }, max: { x: x + half, z: s.max.z } };
    });
}

export interface PropBatches {
  instanced: { kind: PropKind; props: MapProp[] }[];
  merged: MapProp[];
  portal: MapProp[];
}

/**
 * 소품을 그리는 방식으로 나눈다. 반복이 많은 kind는 InstancedMesh(지오메트리 한 벌 + 행렬)가
 * 메모리에 유리하고, 몇 개뿐인 kind는 한 메시로 합치는 편이 드로우콜이 적다.
 * 반투명해질 수 있는 kind는 하나씩 숨길 수 있어야 해서 개수와 관계없이 InstancedMesh로 둔다.
 */
export function planPropBatches(
  props: readonly MapProp[],
  minInstances = INSTANCE_MIN_COUNT,
): PropBatches {
  const byKind = new Map<PropKind, MapProp[]>();
  const portal: MapProp[] = [];
  for (const p of props) {
    if (PORTAL_PROP_KINDS.has(p.kind)) {
      portal.push(p);
      continue;
    }
    const list = byKind.get(p.kind) ?? [];
    list.push(p);
    byKind.set(p.kind, list);
  }
  const instanced: PropBatches['instanced'] = [];
  const merged: MapProp[] = [];
  for (const [kind, list] of byKind) {
    if (list.length >= minInstances || PROP_FADES[kind]) instanced.push({ kind, props: list });
    else merged.push(...list);
  }
  return { instanced, merged, portal };
}

/** 미니게임 입구 아치 자리에 해당하는 미니게임(입구 좌표와 0.5m 안) */
export function gateMinigame(
  map: Pick<MapDef, 'minigameEntrances'>,
  prop: MapProp,
): MinigameId | null {
  const hit = map.minigameEntrances.find(
    (e) => Math.hypot(e.at.x - prop.at.x, e.at.z - prop.at.z) < 0.5,
  );
  return hit?.minigame ?? null;
}
