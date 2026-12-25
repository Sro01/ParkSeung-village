import type { GlowSpot } from './materials';

/** 창살로 나뉜 창문 한 짝은 빛 번짐 하나로 본다(m) */
const MERGE_M = 0.45;

/** 이어진 면끼리 묶어 정점마다 덩어리의 대표 정점 번호를 돌려준다. 면마다 갈라진 정점도 같은 자리면 한 덩어리다 */
function islands(
  pos: ArrayLike<number>,
  index: ArrayLike<number>,
  unit: number,
): (i: number) => number {
  const n = pos.length / 3;
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r] ?? r;
    while (parent[i] !== r) {
      const next = parent[i] ?? r;
      parent[i] = r;
      i = next;
    }
    return r;
  };
  const join = (a: number, b: number) => {
    parent[find(a)] = find(b);
  };
  // 세 좌표를 17비트씩 수 하나로 묶는다(문자열로 묶으면 맵을 열 때 눈에 띄게 멈춘다)
  const cell = (v: number) => Math.round(v / unit) + 65536;
  const at = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const key =
      (cell(pos[i * 3] ?? 0) * 131072 + cell(pos[i * 3 + 1] ?? 0)) * 131072 +
      cell(pos[i * 3 + 2] ?? 0);
    const first = at.get(key);
    if (first === undefined) at.set(key, i);
    else join(i, first);
  }
  for (let i = 0; i + 2 < index.length; i += 3) {
    join(index[i] ?? 0, index[i + 1] ?? 0);
    join(index[i] ?? 0, index[i + 2] ?? 0);
  }
  return find;
}

/**
 * 정점마다 자기가 속한 전구의 가운데(xyz). unit = 같은 자리로 볼 거리.
 * 가운데에서 largest보다 먼 정점이 있는 덩어리(창문·간판)는 오므라들지 않게 정점 자리를 그대로 준다
 */
export function islandCenters(
  pos: ArrayLike<number>,
  index: ArrayLike<number>,
  unit = 0.002,
  largest = Infinity,
): Float32Array {
  const n = pos.length / 3;
  const find = islands(pos, index, unit);
  const sums = new Map<number, [number, number, number, number]>();
  for (let i = 0; i < n; i++) {
    const s = sums.get(find(i)) ?? [0, 0, 0, 0];
    for (let k = 0; k < 3; k++) s[k] = (s[k] ?? 0) + (pos[i * 3 + k] ?? 0);
    s[3]++;
    sums.set(find(i), s);
  }
  const out = new Float32Array(n * 3);
  const large = new Set<number>();
  for (let i = 0; i < n; i++) {
    const [x, y, z, count] = sums.get(find(i)) ?? [0, 0, 0, 1];
    out.set([x / count, y / count, z / count], i * 3);
    const away = [0, 1, 2].map((k) => (pos[i * 3 + k] ?? 0) - (out[i * 3 + k] ?? 0));
    if (Math.hypot(...away) > largest) large.add(find(i));
  }
  for (let i = 0; i < n; i++)
    if (large.has(find(i))) for (let k = 0; k < 3; k++) out[i * 3 + k] = pos[i * 3 + k] ?? 0;
  return out;
}

/**
 * 빛나는 메시를 이어진 덩어리(전구 한 알, 창문 한 칸)로 나눈다.
 * color는 정점마다 RGBA이고, twinkle이면 A를 깜빡임 위상으로 읽는다
 */
export function glowSpots(
  pos: ArrayLike<number>,
  color: ArrayLike<number>,
  index: ArrayLike<number>,
  twinkle: boolean,
): GlowSpot[] {
  const n = pos.length / 3;
  const find = islands(pos, index, 0.002);

  interface Lump {
    min: number[];
    max: number[];
    sum: number[];
    count: number;
  }
  const lumps = new Map<number, Lump>();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    let l = lumps.get(root);
    if (!l) {
      l = {
        min: [Infinity, Infinity, Infinity],
        max: [-Infinity, -Infinity, -Infinity],
        sum: [0, 0, 0, 0],
        count: 0,
      };
      lumps.set(root, l);
    }
    for (let k = 0; k < 3; k++) {
      const v = pos[i * 3 + k] ?? 0;
      l.min[k] = Math.min(l.min[k] ?? v, v);
      l.max[k] = Math.max(l.max[k] ?? v, v);
    }
    for (let k = 0; k < 4; k++) l.sum[k] = (l.sum[k] ?? 0) + (color[i * 4 + k] ?? 1);
    l.count++;
  }

  const spots: GlowSpot[] = [];
  for (const l of lumps.values()) {
    const [x = 0, y = 0, z = 0] = l.min.map((v, k) => (v + (l.max[k] ?? v)) / 2);
    const radius = Math.hypot(...l.min.map((v, k) => (l.max[k] ?? v) - v)) / 2;
    const [r = 1, g = 1, b = 1, a = 0] = l.sum.map((v) => v / l.count);
    const spot = { x, y, z, r, g, b, radius, phase: twinkle ? a : -1 };
    const near = twinkle
      ? undefined
      : spots.find(
          (s) => Math.hypot(s.x - x, s.y - y, s.z - z) < MERGE_M + (s.radius + radius) / 2,
        );
    if (!near) {
      spots.push(spot);
      continue;
    }
    near.radius = Math.max(
      near.radius,
      radius,
      (Math.hypot(near.x - x, near.y - y, near.z - z) + near.radius + radius) / 2,
    );
    near.x = (near.x + x) / 2;
    near.y = (near.y + y) / 2;
    near.z = (near.z + z) / 2;
  }
  return spots;
}
