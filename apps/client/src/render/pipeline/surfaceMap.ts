import type { SurfaceKind } from '@psv/shared';

/** 셰이더의 지면 종류 번호 */
export const KIND_INDEX: Readonly<Record<SurfaceKind, number>> = {
  grass: 0,
  slope: 1,
  road: 2,
  sidewalk: 3,
  plaza: 4,
  paving: 5,
  sand: 6,
  dirt: 7,
  parking: 8,
  snow: 9,
  snowPath: 10,
  ice: 11,
  wood: 12,
  rug: 13,
};

export interface SurfaceRect {
  kind: SurfaceKind;
  min: { x: number; z: number };
  max: { x: number; z: number };
}

/** 땅에 닿은 물체 하나의 바닥 넓이 */
export interface ContactRect {
  x: number;
  z: number;
  rotY: number;
  halfW: number;
  halfD: number;
  /** 어두워짐이 퍼지는 거리(m) */
  reach: number;
}

/** 경계까지 거리를 재는 최대 거리(m). 이 안에서만 경계를 꾸민다 */
export const BORDER_RANGE = 2;
export const TEXELS_PER_M = 4;

const DIAGONAL = Math.SQRT2;

/**
 * 지면 정보 지도(RGBA8). R = 가장 가까운 다른 종류의 번호, G = 그 경계까지 거리(0~BORDER_RANGE),
 * B = 물체 둘레의 접지 어두움(1 = 가장 어둡다), A = 자기 종류 번호
 */
export function bakeSurfaceMap(
  widthM: number,
  depthM: number,
  rects: readonly SurfaceRect[],
  contacts: readonly ContactRect[],
): { data: Uint8Array<ArrayBuffer>; width: number; height: number } {
  const w = Math.max(1, Math.round(widthM * TEXELS_PER_M));
  const h = Math.max(1, Math.round(depthM * TEXELS_PER_M));
  const own = new Uint8Array(w * h);
  const clampX = (v: number) => Math.min(w, Math.max(0, Math.round(v * TEXELS_PER_M)));
  const clampZ = (v: number) => Math.min(h, Math.max(0, Math.round(v * TEXELS_PER_M)));
  for (const r of rects)
    for (let z = clampZ(r.min.z); z < clampZ(r.max.z); z++)
      own.fill(KIND_INDEX[r.kind], z * w + clampX(r.min.x), z * w + clampX(r.max.x));

  // 두 번 훑어 가까운 경계의 거리와 건너편 종류를 퍼뜨린다
  const dist = new Float32Array(w * h).fill(1e6);
  const other = Uint8Array.from(own);
  const relax = (i: number, j: number, step: number) => {
    if (own[i] !== own[j]) {
      if (step / 2 < (dist[i] ?? 0)) {
        dist[i] = step / 2;
        other[i] = own[j] ?? 0;
      }
    } else if ((dist[j] ?? 0) + step < (dist[i] ?? 0)) {
      dist[i] = (dist[j] ?? 0) + step;
      other[i] = other[j] ?? 0;
    }
  };
  const sweep = (dir: 1 | -1) => {
    for (let n = 0; n < w * h; n++) {
      const i = dir === 1 ? n : w * h - 1 - n;
      const x = i % w;
      const z = (i - x) / w;
      const back = x - dir >= 0 && x - dir < w;
      const ahead = x + dir >= 0 && x + dir < w;
      const row = z - dir >= 0 && z - dir < h;
      if (back) relax(i, i - dir, 1);
      if (row) relax(i, i - dir * w, 1);
      if (row && back) relax(i, i - dir * w - dir, DIAGONAL);
      if (row && ahead) relax(i, i - dir * w + dir, DIAGONAL);
    }
  };
  // 경계는 양쪽에서 재야 하므로 종류가 바뀌는 칸을 먼저 표시한 뒤 퍼뜨린다
  for (let z = 0; z < h; z++)
    for (let x = 0; x < w; x++) {
      const i = z * w + x;
      if (x > 0) relax(i, i - 1, 1);
      if (x + 1 < w) relax(i, i + 1, 1);
      if (z > 0) relax(i, i - w, 1);
      if (z + 1 < h) relax(i, i + w, 1);
    }
  sweep(1);
  sweep(-1);

  const contact = new Float32Array(w * h);
  for (const c of contacts) {
    const span = Math.hypot(c.halfW, c.halfD) + c.reach;
    const cos = Math.cos(c.rotY);
    const sin = Math.sin(c.rotY);
    for (let z = clampZ(c.z - span); z < clampZ(c.z + span); z++)
      for (let x = clampX(c.x - span); x < clampX(c.x + span); x++) {
        const dx = (x + 0.5) / TEXELS_PER_M - c.x;
        const dz = (z + 0.5) / TEXELS_PER_M - c.z;
        const lx = Math.max(0, Math.abs(dx * cos - dz * sin) - c.halfW);
        const lz = Math.max(0, Math.abs(dx * sin + dz * cos) - c.halfD);
        const k = Math.max(0, 1 - Math.hypot(lx, lz) / c.reach);
        const i = z * w + x;
        contact[i] = Math.max(contact[i] ?? 0, k * k);
      }
  }

  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = other[i] ?? 0;
    data[i * 4 + 1] = Math.min(1, (dist[i] ?? 0) / TEXELS_PER_M / BORDER_RANGE) * 255;
    data[i * 4 + 2] = (contact[i] ?? 0) * 255;
    data[i * 4 + 3] = own[i] ?? 0;
  }
  return { data, width: w, height: h };
}

/** 바닥 빛 지도의 1.0이 뜻하는 세기 */
export const GLOW_RANGE = 3;
const GLOW_TEXELS_PER_M = 2;
const GLOW_REACH = 4;

export interface GroundGlow {
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
  radius: number;
}

/**
 * 전구·창문이 바닥에 떨어뜨리는 빛을 한 번 구워 둔다(RGBA8, 제곱근으로 담는다).
 * 전구가 천 개여도 그릴 때는 텍스처 한 번만 읽는다
 */
export function bakeGroundGlow(
  widthM: number,
  depthM: number,
  spots: readonly GroundGlow[],
  strength: number,
): { data: Uint8Array<ArrayBuffer>; width: number; height: number } {
  const w = Math.max(1, Math.round(widthM * GLOW_TEXELS_PER_M));
  const h = Math.max(1, Math.round(depthM * GLOW_TEXELS_PER_M));
  const sum = new Float32Array(w * h * 3);
  for (const s of spots) {
    // 전구는 작아도 밝다: 넓이에 비례시키되 가장 작은 값을 둔다
    const power = strength * Math.min(1.6, 0.2 + s.radius * 1.6);
    const high = Math.max(0.35, s.y);
    const x0 = Math.max(0, Math.floor((s.x - GLOW_REACH) * GLOW_TEXELS_PER_M));
    const x1 = Math.min(w, Math.ceil((s.x + GLOW_REACH) * GLOW_TEXELS_PER_M));
    const z0 = Math.max(0, Math.floor((s.z - GLOW_REACH) * GLOW_TEXELS_PER_M));
    const z1 = Math.min(h, Math.ceil((s.z + GLOW_REACH) * GLOW_TEXELS_PER_M));
    for (let z = z0; z < z1; z++)
      for (let x = x0; x < x1; x++) {
        const dx = (x + 0.5) / GLOW_TEXELS_PER_M - s.x;
        const dz = (z + 0.5) / GLOW_TEXELS_PER_M - s.z;
        const flat = dx * dx + dz * dz;
        const edge = Math.max(0, 1 - flat / (GLOW_REACH * GLOW_REACH));
        const k = (power * edge * edge) / (1 + (flat + high * high) * 0.55);
        const i = (z * w + x) * 3;
        sum[i] = (sum[i] ?? 0) + s.r * k;
        sum[i + 1] = (sum[i + 1] ?? 0) + s.g * k;
        sum[i + 2] = (sum[i + 2] ?? 0) + s.b * k;
      }
  }
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    for (let k = 0; k < 3; k++)
      data[i * 4 + k] = Math.sqrt(Math.min(1, (sum[i * 3 + k] ?? 0) / GLOW_RANGE)) * 255;
    data[i * 4 + 3] = 255;
  }
  return { data, width: w, height: h };
}
