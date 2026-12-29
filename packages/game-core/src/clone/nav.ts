import { cellOf, isWalkable, type CloneMapDef, type Vec2, type WalkGrid } from '@psv/shared';
import { canStand } from '../walk';

// 맵의 칸(0.5m 이상)보다 크지 않아야 몸 검사에서 빠지는 칸이 없다
const NAV_CELL = 0.5;
const EDGE = 1e-6;

/** 칸 안 어디에 서도 몸이 벽에 닿지 않는 칸만 남긴 격자. 여기서 난 길을 걸으면 벽에 비비지 않는다 */
export function createCloneNav(map: WalkGrid): WalkGrid {
  const widthCells = Math.floor((map.widthCells * map.cellSize) / NAV_CELL);
  const depthCells = Math.floor((map.depthCells * map.cellSize) / NAV_CELL);
  const sides = (cell: number) => [cell * NAV_CELL + EDGE, (cell + 1) * NAV_CELL - EDGE];
  const roomy = (cx: number, cz: number) =>
    sides(cx).every((x) => sides(cz).every((z) => canStand(map, x, z)));
  return {
    widthCells,
    depthCells,
    cellSize: NAV_CELL,
    blocked: Array.from({ length: depthCells }, (_, cz) =>
      Array.from({ length: widthCells }, (_, cx) => (roomy(cx, cz) ? '.' : '#')).join(''),
    ),
  };
}

/** at이 든 칸의 가운데 */
export function cellMiddle(nav: WalkGrid, at: Vec2): Vec2 {
  const { cx, cz } = cellOf(nav, at);
  return { x: (cx + 0.5) * nav.cellSize, z: (cz + 0.5) * nav.cellSize };
}

export const distance = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.z - b.z);

/** 제자리에서 무작위로 섞는다 */
export function shuffle<T>(list: T[], random: () => number): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
  return list;
}

/** 서로 apart 넘게 떨어진 시작 자리 count개. 그릇 곁과 noSpawn은 쓰지 않는다. 자리가 모자라면 간격을 줄인다 */
export function pickCloneSpots(
  map: CloneMapDef,
  nav: WalkGrid,
  count: number,
  { apart, bowlApart }: { apart: number; bowlApart: number },
  random: () => number,
): Vec2[] {
  const spots: Vec2[] = [];
  for (let cz = 0; cz < nav.depthCells; cz++)
    for (let cx = 0; cx < nav.widthCells; cx++) {
      const at = { x: (cx + random()) * NAV_CELL, z: (cz + random()) * NAV_CELL };
      if (!isWalkable(nav, at) || map.bowls.some((b) => distance(b, at) < bowlApart)) continue;
      if (
        map.noSpawn.some(
          ({ min, max }) => at.x >= min.x && at.x <= max.x && at.z >= min.z && at.z <= max.z,
        )
      )
        continue;
      spots.push(at);
    }
  if (spots.length < count) throw new Error(`${map.id}: 시작 자리가 모자란다`);
  shuffle(spots, random);
  for (let gap = apart; ; gap = gap > 0.1 ? gap / 2 : 0) {
    const picked: Vec2[] = [];
    for (const at of spots) {
      if (picked.length === count) break;
      if (picked.every((p) => distance(p, at) >= gap)) picked.push(at);
    }
    if (picked.length === count) return picked;
  }
}
