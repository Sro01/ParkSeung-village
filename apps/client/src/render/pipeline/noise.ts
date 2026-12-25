import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping } from 'three';

const SIZE = 256;

/** 같은 값이 늘 나오는 난수(0~1) */
export function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** period칸마다 되풀이되는 값 노이즈 */
function tiled(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smooth(x - x0);
  const fy = smooth(y - y0);
  const at = (i: number, j: number) => hash2((x0 + i) % period, (y0 + j) % period, seed);
  const a = at(0, 0) * (1 - fx) + at(1, 0) * fx;
  const b = at(0, 1) * (1 - fx) + at(1, 1) * fx;
  return a * (1 - fy) + b * fy;
}

function fbm(u: number, v: number, period: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  for (let o = 0; o < 4; o++) {
    sum += amp * tiled(u, v, period << o, seed + o);
    amp /= 2;
  }
  return sum / 0.9375;
}

/**
 * 지면 결·구름이 함께 쓰는 이음매 없는 노이즈. 셰이더에서 계산하지 않고 읽기만 해서 싸고,
 * 밉맵이 먼 곳의 결을 뭉개 지글거리지 않는다. R·A = 큰 얼룩, G = 알갱이, B = 중간 얼룩
 */
export function createNoiseTexture(): DataTexture {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE;
      const v = y / SIZE;
      const i = (y * SIZE + x) * 4;
      data[i] = fbm(u, v, 4, 11) * 255;
      data[i + 1] = hash2(x, y, 5) * 255;
      data[i + 2] = fbm(u, v, 24, 31) * 255;
      data[i + 3] = fbm(u, v, 6, 71) * 255;
    }
  const t = new DataTexture(data, SIZE, SIZE);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
