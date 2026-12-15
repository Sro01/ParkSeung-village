import { cellOf, isWalkable } from '@psv/shared';
import type { MapDef, Vec2 } from '@psv/shared';

const DIRS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];
// 단순화한 직선이 벽 모서리를 스치지 않게 좌우로 이만큼(칸 비율) 띄운 선도 함께 본다.
const CLEARANCE = 0.2;
const EPS = 1e-9;

function open(map: MapDef, cx: number, cz: number): boolean {
  return map.blocked[cz]?.[cx] === '.';
}

function center(map: MapDef, cx: number, cz: number): Vec2 {
  return { x: (cx + 0.5) * map.cellSize, z: (cz + 0.5) * map.cellSize };
}

/** 선분이 지나는 칸을 모두 훑는다(정확히 모서리를 지나면 양옆 칸도 통행 가능해야 한다). */
function rayClear(map: MapDef, ax: number, az: number, bx: number, bz: number): boolean {
  const s = map.cellSize;
  let cx = Math.floor(ax / s);
  let cz = Math.floor(az / s);
  if (!open(map, cx, cz)) return false;
  const ex = Math.floor(bx / s);
  const ez = Math.floor(bz / s);
  const dx = bx - ax;
  const dz = bz - az;
  const stepX = Math.sign(dx);
  const stepZ = Math.sign(dz);
  const tDeltaX = stepX === 0 ? Infinity : s / Math.abs(dx);
  const tDeltaZ = stepZ === 0 ? Infinity : s / Math.abs(dz);
  let tMaxX = stepX === 0 ? Infinity : ((stepX > 0 ? cx + 1 : cx) * s - ax) / dx;
  let tMaxZ = stepZ === 0 ? Infinity : ((stepZ > 0 ? cz + 1 : cz) * s - az) / dz;
  let left = Math.abs(ex - cx) + Math.abs(ez - cz);
  while (left > 0) {
    if (Math.abs(tMaxX - tMaxZ) < EPS) {
      if (!open(map, cx + stepX, cz) || !open(map, cx, cz + stepZ)) return false;
      cx += stepX;
      cz += stepZ;
      tMaxX += tDeltaX;
      tMaxZ += tDeltaZ;
      left -= 2;
    } else if (tMaxX < tMaxZ) {
      cx += stepX;
      tMaxX += tDeltaX;
      left -= 1;
    } else {
      cz += stepZ;
      tMaxZ += tDeltaZ;
      left -= 1;
    }
    if (!open(map, cx, cz)) return false;
  }
  return true;
}

/** a→b 직선과 좌우로 조금 띄운 두 직선이 모두 통행 칸만 지나면 true */
export function segmentClear(map: MapDef, a: Vec2, b: Vec2): boolean {
  if (!rayClear(map, a.x, a.z, b.x, b.z)) return false;
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  if (len < EPS) return true;
  const ox = (-(b.z - a.z) / len) * CLEARANCE * map.cellSize;
  const oz = ((b.x - a.x) / len) * CLEARANCE * map.cellSize;
  return (
    rayClear(map, a.x + ox, a.z + oz, b.x + ox, b.z + oz) &&
    rayClear(map, a.x - ox, a.z - oz, b.x - ox, b.z - oz)
  );
}

/** p가 통행 칸이면 그대로, 아니면 maxCells 안에서 가장 가까운 통행 칸의 중심. 없으면 null */
export function nearestWalkable(map: MapDef, p: Vec2, maxCells = 8): Vec2 | null {
  if (isWalkable(map, p)) return { x: p.x, z: p.z };
  const { cx, cz } = cellOf(map, p);
  let best: Vec2 | null = null;
  let bestD = Infinity;
  for (let r = 1; r <= maxCells; r++) {
    for (let z = cz - r; z <= cz + r; z++) {
      for (let x = cx - r; x <= cx + r; x++) {
        if (Math.max(Math.abs(x - cx), Math.abs(z - cz)) !== r || !open(map, x, z)) continue;
        const c = center(map, x, z);
        const d = Math.hypot(c.x - p.x, c.z - p.z);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
    }
    // 다음 고리의 칸은 r·cellSize보다 가까울 수 없다
    if (best && bestD <= r * map.cellSize) return best;
  }
  return best;
}

class MinHeap {
  private readonly items: number[] = [];
  constructor(private readonly key: Float64Array) {}

  get size(): number {
    return this.items.length;
  }

  push(v: number): void {
    const a = this.items;
    a.push(v);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      const pv = a[p] ?? 0;
      if ((this.key[pv] ?? 0) <= (this.key[v] ?? 0)) break;
      a[i] = pv;
      i = p;
    }
    a[i] = v;
  }

  pop(): number {
    const a = this.items;
    const top = a[0] ?? -1;
    const last = a.pop();
    if (last === undefined || a.length === 0) return top;
    const k = this.key[last] ?? 0;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      if (l >= a.length) break;
      const r = l + 1;
      const lv = a[l] ?? 0;
      const rv = a[r];
      const c = rv !== undefined && (this.key[rv] ?? 0) < (this.key[lv] ?? 0) ? r : l;
      const cv = a[c] ?? 0;
      if ((this.key[cv] ?? 0) >= k) break;
      a[i] = cv;
      i = c;
    }
    a[i] = last;
    return top;
  }
}

/**
 * 8방향 격자 A*. 돌려주는 점 목록에 출발점은 없고 마지막 점은 항상 to 그대로다.
 * 같은 칸이면 [to]. 출발·도착이 막힌 칸(격자 밖 포함)이거나 길이 없으면 null.
 */
export function findPath(map: MapDef, from: Vec2, to: Vec2): Vec2[] | null {
  if (!isWalkable(map, from) || !isWalkable(map, to)) return null;
  const s = cellOf(map, from);
  const e = cellOf(map, to);
  if (s.cx === e.cx && s.cz === e.cz) return [{ x: to.x, z: to.z }];

  const w = map.widthCells;
  const n = w * map.depthCells;
  const g = new Float64Array(n).fill(Infinity);
  const f = new Float64Array(n).fill(Infinity);
  const parent = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  const heap = new MinHeap(f);
  const start = s.cz * w + s.cx;
  const goal = e.cz * w + e.cx;
  const h = (cx: number, cz: number): number => {
    const dx = Math.abs(cx - e.cx);
    const dz = Math.abs(cz - e.cz);
    return dx + dz + (Math.SQRT2 - 2) * Math.min(dx, dz);
  };
  g[start] = 0;
  f[start] = h(s.cx, s.cz);
  heap.push(start);

  while (heap.size > 0) {
    const cur = heap.pop();
    if (cur === goal) break;
    if (closed[cur]) continue;
    closed[cur] = 1;
    const cx = cur % w;
    const cz = (cur - cx) / w;
    const gc = g[cur] ?? Infinity;
    for (const [dx, dz] of DIRS) {
      const nx = cx + dx;
      const nz = cz + dz;
      if (!open(map, nx, nz)) continue;
      const diagonal = dx !== 0 && dz !== 0;
      if (diagonal && (!open(map, cx + dx, cz) || !open(map, cx, cz + dz))) continue;
      const ni = nz * w + nx;
      if (closed[ni]) continue;
      const ng = gc + (diagonal ? Math.SQRT2 : 1);
      if (ng < (g[ni] ?? Infinity)) {
        g[ni] = ng;
        f[ni] = ng + h(nx, nz);
        parent[ni] = cur;
        heap.push(ni);
      }
    }
  }
  if (parent[goal] === -1) return null;

  const cells: Vec2[] = [];
  for (let c = parent[goal] ?? -1; c !== start && c !== -1; c = parent[c] ?? -1) {
    cells.push(center(map, c % w, Math.floor(c / w)));
  }
  cells.reverse();
  cells.push({ x: to.x, z: to.z });
  return simplify(map, from, cells);
}

function simplify(map: MapDef, from: Vec2, pts: readonly Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  let anchor = from;
  let i = 0;
  while (i < pts.length) {
    // 이웃한 점끼리는 A*가 이미 보장하므로 바로 다음 점은 검사 없이 받고, 더 먼 점까지 트였으면 건너뛴다.
    let j = i;
    for (;;) {
      const next = pts[j + 1];
      if (!next || !segmentClear(map, anchor, next)) break;
      j++;
    }
    const keep = pts[j];
    if (!keep) break;
    out.push(keep);
    anchor = keep;
    i = j + 1;
  }
  return out;
}
