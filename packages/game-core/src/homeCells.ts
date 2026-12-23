import { furnitureDef, furnitureSize, MAPS, type PlacedFurniture, type Vec2 } from '@psv/shared';

export type Layout = readonly PlacedFurniture[];

export interface Cells {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** 차지하는 칸 범위(x1·z1은 포함하지 않음) */
export function cellsOf(item: PlacedFurniture): Cells {
  const def = furnitureDef(item.id);
  const { w, d } = def ? furnitureSize(def, item.rot) : { w: 0, d: 0 };
  return { x0: item.x, z0: item.z, x1: item.x + w, z1: item.z + d };
}

/** 범위 가장자리까지의 거리(m). 안에 있으면 0 */
export function distanceTo(c: Cells, at: Vec2): number {
  return Math.hypot(Math.max(c.x0 - at.x, 0, at.x - c.x1), Math.max(c.z0 - at.z, 0, at.z - c.z1));
}

/** 가구 가장자리까지의 거리(m). 그 위에 있으면 0 */
export function edgeDistance(item: PlacedFurniture, at: Vec2): number {
  return distanceTo(cellsOf(item), at);
}

/** 빈 방의 격자에서 cells를 막은 것 */
export function blockCells(cells: readonly Cells[]): string[] {
  const rows = MAPS.myroom.blocked.map((r) => [...r]);
  for (const c of cells) for (const row of rows.slice(c.z0, c.z1)) row.fill('#', c.x0, c.x1);
  return rows.map((r) => r.join(''));
}

/** 놓는 가구를 모두 막은 격자 */
export function walkGrid(layout: Layout): string[] {
  return blockCells(layout.filter((i) => furnitureDef(i.id)?.solid).map(cellsOf));
}

/** 원점이 at이고 ry만큼 돌린 물건의 로컬 좌표를 맵 좌표로(three.js rotation.y와 같음) */
export function toWorld(at: Vec2, ry: number, local: Vec2): Vec2 {
  const cos = Math.cos(ry);
  const sin = Math.sin(ry);
  return {
    x: at.x + local.x * cos + local.z * sin,
    z: at.z - local.x * sin + local.z * cos,
  };
}
