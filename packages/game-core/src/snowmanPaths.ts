import { cellOf, type MapDef, type Snowman, type Vec2 } from '@psv/shared';

type Placed = Pick<Snowman, 'x' | 'z' | 'balls'>;

// 눈사람 겉면에서 이만큼(m) 떨어져야 지나갈 수 있다고 본다. 화면의 주민 몸(0.25m)보다 조금 넉넉하다
const BODY_CLEARANCE_M = 0.35;

/**
 * 새 눈사람이 길을 막지 않는지 보는 검사를 만든다: 스폰에서 갈 수 있던 칸은 놓은 뒤에도 갈 수 있어야 한다
 * (눈사람이 덮는 칸은 뺀다). 칸 가운데와 그 사이(반 칸)만 짚으므로 좁은 틈은 막힌 것으로 친다
 */
export function pathGuard(
  map: MapDef,
  snowmen: readonly Placed[],
): (at: Vec2, radius: number) => boolean {
  // 반 칸 격자. 홀수 번째가 칸의 가운데다
  const half = map.cellSize / 2;
  const width = map.widthCells * 2 + 1;
  const depth = map.depthCells * 2 + 1;

  const cover = (mask: Uint8Array, at: Vec2, radius: number): void => {
    const r = radius + BODY_CLEARANCE_M;
    const last = (v: number, size: number) => Math.min(size - 1, Math.floor((v + r) / half));
    for (let j = Math.max(0, Math.ceil((at.z - r) / half)); j <= last(at.z, depth); j++)
      for (let i = Math.max(0, Math.ceil((at.x - r) / half)); i <= last(at.x, width); i++)
        if (Math.hypot(i * half - at.x, j * half - at.z) < r) mask[j * width + i] = 1;
  };

  const start = cellOf(map, map.spawn);
  const flood = (mask: Uint8Array): Uint8Array => {
    const seen = new Uint8Array(mask.length);
    const first = (start.cz * 2 + 1) * width + start.cx * 2 + 1;
    const stack = [first];
    seen[first] = 1;
    for (let node = stack.pop(); node !== undefined; node = stack.pop())
      for (const step of [1, -1, width, -width]) {
        const next = node + step * 2;
        if (seen[next] || mask[node + step] || mask[next]) continue;
        const row = map.blocked[(Math.floor(next / width) - 1) / 2];
        if (row?.[((next % width) - 1) / 2] !== '.') continue;
        seen[next] = 1;
        stack.push(next);
      }
    return seen;
  };

  const now = new Uint8Array(width * depth);
  for (const snowman of snowmen) cover(now, snowman, snowman.balls[0] ?? 0);
  const before = flood(now);
  return (at, radius) => {
    const mask = now.slice();
    cover(mask, at, radius);
    const after = flood(mask);
    return before.every((open, node) => open === 0 || mask[node] === 1 || after[node] === 1);
  };
}
