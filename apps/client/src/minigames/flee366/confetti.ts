import { createRng } from '@psv/game-core';
import { BufferAttribute, BufferGeometry, Color, Points, PointsMaterial } from 'three';

const COUNT = 90;
const LIFE_MS = 3200;
const COLORS = ['#ff5f9e', '#ffd23f', '#5fd0ff', '#8be36b', '#b58bff', '#ffffff'];

export interface Confetti {
  readonly points: Points;
  /** 367일째의 기적: 주민 머리 위에서 색종이가 흩날리기 시작한다 */
  burst(): void;
  /** 주민 위치(x,z)를 따라 내려오며 흩날린다. 끝나면 숨긴다 */
  update(dtMs: number, x: number, z: number): void;
  dispose(): void;
}

export function createConfetti(): Confetti {
  const rand = createRng('flee366-confetti');
  const geometry = new BufferGeometry();
  const positions = new Float32Array(COUNT * 3);
  const colors = new Float32Array(COUNT * 3);
  // 입자마다 퍼지는 자리·떨어지는 속도·흔들림 위상(고정값)
  const seed = Array.from({ length: COUNT }, () => ({
    dx: (rand() - 0.5) * 9,
    dz: (rand() - 0.5) * 7 + 1,
    fall: 1.6 + rand() * 1.8,
    phase: rand() * Math.PI * 2,
    delay: rand() * 0.45,
  }));
  const tmp = new Color();
  seed.forEach((_, i) => {
    tmp.set(COLORS[i % COLORS.length] ?? '#ffffff');
    colors.set([tmp.r, tmp.g, tmp.b], i * 3);
  });
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('color', new BufferAttribute(colors, 3));
  const material = new PointsMaterial({ size: 0.22, vertexColors: true, fog: false });
  const points = new Points(geometry, material);
  points.name = 'Confetti';
  points.frustumCulled = false;
  points.visible = false;
  let age = Number.POSITIVE_INFINITY;

  return {
    points,
    burst() {
      age = 0;
      points.visible = true;
    },
    update(dtMs, x, z) {
      if (!points.visible) return;
      age += dtMs;
      if (age >= LIFE_MS) {
        points.visible = false;
        return;
      }
      const sec = age / 1000;
      seed.forEach((s, i) => {
        const t = Math.max(0, sec - s.delay);
        positions[i * 3] = x + s.dx + Math.sin(t * 3 + s.phase) * 0.4;
        positions[i * 3 + 1] = Math.max(0.05, 6.5 - s.fall * t);
        positions[i * 3 + 2] = z + s.dz;
      });
      geometry.getAttribute('position').needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      points.removeFromParent();
    },
  };
}
