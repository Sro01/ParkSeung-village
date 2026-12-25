import { createRng } from '@psv/game-core';
import type { BufferGeometry } from 'three';
import { Group, Mesh, MeshLambertMaterial } from 'three';
import { markStatic } from '@/render/pipeline';
import { createParts } from './parts';

/** 길 조각 하나의 길이(m). 흰 점선 주기(4m)의 배수 */
export const SEGMENT_LENGTH = 32;
const SEGMENT_COUNT = 6;
/** 그림자를 굽는 가까운 조각 수(뒤 하나 포함) */
const SHADED_COUNT = 4;
const VARIANTS = 4;

const ROAD = '#5f6474';
const SIDEWALK = '#dccfb2';
const CURB = '#efe6d2';
const GRASS_A = '#8fd16c';
const GRASS_B = '#7fc45f';
const WALLS = ['#ffd9d0', '#fff1b8', '#cfe8ff', '#e1d4ff', '#d3f2cf', '#ffe0b3'];
const ROOFS = ['#d95b5b', '#5b7fd9', '#8a5ad9', '#d98a3a', '#4aa38c'];
const LEAVES = ['#5fbf5a', '#4fae52', '#7ccb62'];

function buildVariant(seed: number): BufferGeometry {
  const rand = createRng(`flee366-track:${seed}`);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)] ?? list[0]!;
  const p = createParts();
  const L = SEGMENT_LENGTH;
  const mid = -L / 2;
  // 조각이 맞닿는 곳에 래스터 틈이 비치지 않게 바닥 상자만 살짝 겹친다
  const LG = L + 0.08;

  // 길과 땅(윗면 y=0 기준)
  p.box(0, -0.05, mid, 6.4, 0.1, LG, ROAD);
  p.box(-4.1, 0.075, mid, 1.8, 0.15, LG, SIDEWALK);
  p.box(4.1, 0.075, mid, 1.8, 0.15, LG, SIDEWALK);
  p.box(-3.25, 0.09, mid, 0.1, 0.18, LG, CURB);
  p.box(3.25, 0.09, mid, 0.1, 0.18, LG, CURB);
  p.box(-24, -0.06, mid, 38, 0.1, LG, seed % 2 === 0 ? GRASS_A : GRASS_B);
  p.box(24, -0.06, mid, 38, 0.1, LG, seed % 2 === 0 ? GRASS_B : GRASS_A);

  // 노란 중앙선(이중)과 레인 사이 흰 점선, 길 가장자리 선
  p.box(-0.07, 0.012, mid, 0.07, 0.02, LG, '#ffcf2e');
  p.box(0.07, 0.012, mid, 0.07, 0.02, LG, '#ffcf2e');
  p.box(-3.0, 0.012, mid, 0.08, 0.02, LG, '#f2f2f2');
  p.box(3.0, 0.012, mid, 0.08, 0.02, LG, '#f2f2f2');
  for (let z = -1; z > -L; z -= 4) {
    for (const x of [-0.9, 0.9]) p.box(x, 0.012, z - 0.5, 0.08, 0.02, 2, '#f2f2f2');
  }

  for (const side of [-1, 1]) {
    // 집: 길에서 떨어진 잔디 위. 한 조각에 두 채
    for (const [z, jitter] of [
      [-8, rand() * 4 - 2],
      [-24, rand() * 4 - 2],
    ] as const) {
      const w = 4.2 + rand() * 2;
      const d = 4.2 + rand() * 1.6;
      const x = side * (11.2 + rand() * 3);
      const zc = z + jitter;
      const wall = pick(WALLS);
      p.box(x, 1.6, zc, w, 3.2, d, wall);
      p.cone(x, 3.2, zc, Math.max(w, d) * 0.78, 1.9, pick(ROOFS));
      // 길을 보는 쪽 문과 창
      const face = x - side * (w / 2 + 0.02);
      p.box(face, 0.9, zc, 0.06, 1.8, 0.9, '#8a5a3a');
      p.box(face, 1.9, zc - d * 0.28, 0.06, 0.8, 0.8, '#9fd8ff');
      p.box(face, 1.9, zc + d * 0.28, 0.06, 0.8, 0.8, '#9fd8ff');
      // 집 앞 작은 울타리 둔덕
      p.box(side * 7.4, 0.3, zc, 0.5, 0.6, d + 1.2, '#7bbf5a');
    }

    // 가로수: 인도 바깥 가장자리
    for (const z of [-5 - rand() * 3, -21 - rand() * 3]) {
      const x = side * 7.2;
      p.cylinder(x, 0, z, 0.14, 0.2, 1.6, '#7a5230');
      p.blob(x, 2.5, z, 1.25, pick(LEAVES));
      p.blob(x + 0.3, 3.3, z - 0.2, 0.8, pick(LEAVES));
    }

    // 가로등: 인도 길 쪽, 16m마다
    for (const z of [-14, -30]) {
      const x = side * 3.8;
      p.cylinder(x, 0, z, 0.06, 0.09, 3.6, '#4d5560');
      p.box(x - side * 0.3, 3.65, z, 0.7, 0.07, 0.07, '#4d5560');
      p.box(x - side * 0.62, 3.55, z, 0.4, 0.14, 0.3, '#ffe27a');
    }

    // 벤치와 꽃밭이 가끔
    if (rand() < 0.7) {
      const z = -10 - rand() * 12;
      p.box(side * 4.5, 0.45, z, 0.5, 0.08, 1.4, '#a9743e');
      p.box(side * 4.75, 0.7, z, 0.08, 0.4, 1.4, '#a9743e');
    }
  }
  return p.build();
}

export interface Track {
  readonly root: Group;
  /** 달린 거리(m)에 맞춰 지나간 조각을 앞으로 옮긴다. 새 지오메트리를 만들지 않는다 */
  update(distance: number): void;
  dispose(): void;
}

export function createTrack(): Track {
  const variants = Array.from({ length: VARIANTS }, (_, i) => buildVariant(i));
  const material = new MeshLambertMaterial({ vertexColors: true });
  const root = new Group();
  root.name = 'Flee366Track';
  // 매 프레임 그리는 그림자는 주민 둘레 20m뿐이라 집 그림자가 네모나게 잘린다. 조각이 바뀔 때만 통째로 굽는다.
  // 안개에 묻히는 먼 조각까지 구우면 지도 한 칸이 커져 그림자가 거칠어진다
  const near = new Group();
  markStatic(near);
  root.add(near);
  const segments = Array.from({ length: SEGMENT_COUNT }, (_, i) => {
    const mesh = new Mesh(variants[i % VARIANTS], material);
    mesh.name = `TrackSegment${i}`;
    return { mesh, k: i - 1 };
  });
  let lowest = Number.NaN;

  const place = (distance: number) => {
    // 카메라가 주민 뒤에 있으므로 지금 조각 하나 뒤까지 남긴다
    const lo = Math.floor(distance / SEGMENT_LENGTH) - 1;
    if (lo === lowest) return;
    lowest = lo;
    for (const s of segments) {
      while (s.k < lo) s.k += SEGMENT_COUNT;
      s.mesh.position.z = -s.k * SEGMENT_LENGTH;
      (s.k < lo + SHADED_COUNT ? near : root).add(s.mesh);
      s.mesh.geometry = variants[((s.k % VARIANTS) + VARIANTS) % VARIANTS] ?? s.mesh.geometry;
    }
  };
  place(0);

  return {
    root,
    update: place,
    dispose() {
      for (const g of variants) g.dispose();
      material.dispose();
      root.removeFromParent();
    },
  };
}
