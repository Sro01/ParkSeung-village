import { PROP_FOOTPRINTS } from './types';
import type { MapDef, MapProp, SurfaceKind, Vec2, WalkGrid } from './types';

type GridSize = Omit<WalkGrid, 'blocked'>;

export interface Rect {
  min: Vec2;
  max: Vec2;
}

const EPS = 1e-6;

export function cellOf(map: Pick<MapDef, 'cellSize'>, p: Vec2): { cx: number; cz: number } {
  return { cx: Math.floor(p.x / map.cellSize), cz: Math.floor(p.z / map.cellSize) };
}

export function isWalkable(map: Pick<WalkGrid, 'blocked' | 'cellSize'>, p: Vec2): boolean {
  const { cx, cz } = cellOf(map, p);
  return map.blocked[cz]?.[cx] === '.';
}

/** 그 자리의 바닥. 겹친 바닥은 나중에 깐 것이 위다. 깔린 것이 없으면 null */
export function surfaceAt(map: Pick<MapDef, 'surfaces'>, at: Vec2): SurfaceKind | null {
  let top: SurfaceKind | null = null;
  for (const { kind, min, max } of map.surfaces)
    if (at.x >= min.x && at.x <= max.x && at.z >= min.z && at.z <= max.z) top = kind;
  return top;
}

/** 지면 높이(m). 계단 축(from→to)에 투영해 0~topY로 보간하므로 윗단 전체가 topY, 아래 평지가 0이다. */
export function groundHeight(map: Pick<MapDef, 'heightAt'>, p: Vec2): number {
  if (map.heightAt === undefined || map.heightAt === 'flat') return 0;
  const { from, to, topY } = map.heightAt.stairs;
  const ax = to.x - from.x;
  const az = to.z - from.z;
  const t = ((p.x - from.x) * ax + (p.z - from.z) * az) / (ax * ax + az * az);
  return topY * Math.min(1, Math.max(0, t));
}

/** 소품 발자국 사각형(회전 반영). 90도 단위 회전만 다룬다. */
export function propRect(prop: MapProp): Rect {
  const fp = PROP_FOOTPRINTS[prop.kind];
  const sideways = Math.abs(Math.round(prop.rotY / (Math.PI / 2))) % 2 === 1;
  const hw = (sideways ? fp.d : fp.w) / 2;
  const hd = (sideways ? fp.w : fp.d) / 2;
  return {
    min: { x: prop.at.x - hw, z: prop.at.z - hd },
    max: { x: prop.at.x + hw, z: prop.at.z + hd },
  };
}

/** 사각형이 조금이라도 걸치는 칸(격자 밖 칸 포함) */
export function rectCells(map: Pick<MapDef, 'cellSize'>, r: Rect): { cx: number; cz: number }[] {
  const s = map.cellSize;
  const cells: { cx: number; cz: number }[] = [];
  for (let cz = Math.floor(r.min.z / s + EPS); cz < Math.ceil(r.max.z / s - EPS); cz++) {
    for (let cx = Math.floor(r.min.x / s + EPS); cx < Math.ceil(r.max.x / s - EPS); cx++) {
      cells.push({ cx, cz });
    }
  }
  return cells;
}

export function propCells(
  map: Pick<MapDef, 'cellSize'>,
  prop: MapProp,
): { cx: number; cz: number }[] {
  return rectCells(map, propRect(prop));
}

/** 가장자리 + 막는 지형 사각형 + 통과 불가 소품 발자국을 막은 격자 */
export function buildBlocked(
  size: GridSize,
  props: readonly MapProp[],
  walls: readonly Rect[],
): string[] {
  const { widthCells: w, depthCells: d } = size;
  const grid = Array.from({ length: d }, (_, z) =>
    Array.from({ length: w }, (_, x) =>
      x === 0 || z === 0 || x === w - 1 || z === d - 1 ? '#' : '.',
    ),
  );
  const block = ({ cx, cz }: { cx: number; cz: number }): void => {
    const row = grid[cz];
    if (row && cx >= 0 && cx < w) row[cx] = '#';
  };
  walls.forEach((r) => rectCells(size, r).forEach(block));
  props
    .filter((p) => !PROP_FOOTPRINTS[p.kind].walkable)
    .forEach((p) => propCells(size, p).forEach(block));
  return grid.map((row) => row.join(''));
}

/** 가장자리 칸 위에 울타리(2m)를 두른다. skip(가장자리 위 중심점)이 참인 자리는 비운다 */
export function borderFences(
  size: Pick<MapDef, 'widthCells' | 'depthCells'>,
  skip: (at: Vec2) => boolean = () => false,
): MapProp[] {
  const { widthCells: w, depthCells: d } = size;
  const fences: MapProp[] = [];
  for (let x = 1; x < w; x += 2) {
    fences.push({ kind: 'fence', at: { x, z: 0.5 }, rotY: 0 });
    fences.push({ kind: 'fence', at: { x, z: d - 0.5 }, rotY: 0 });
  }
  for (let z = 1; z < d; z += 2) {
    fences.push({ kind: 'fence', at: { x: 0.5, z }, rotY: Math.PI / 2 });
    fences.push({ kind: 'fence', at: { x: w - 0.5, z }, rotY: Math.PI / 2 });
  }
  return fences.filter((f) => !skip(f.at));
}
