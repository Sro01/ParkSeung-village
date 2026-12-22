import { BufferAttribute, BufferGeometry, Points, PointsMaterial } from 'three';

const COUNT = 14;
const LIFE_MS = 420;

export interface Sparks {
  readonly points: Points;
  /** 아슬아슬하게 피했을 때 주민 둘레로 반짝임이 퍼진다 */
  burst(): void;
  /** 주민 위치를 따라가며 퍼진다. 끝나면 숨긴다 */
  update(dtMs: number, x: number, y: number, z: number): void;
  dispose(): void;
}

export function createSparks(): Sparks {
  const geometry = new BufferGeometry();
  const positions = new Float32Array(COUNT * 3);
  const attribute = new BufferAttribute(positions, 3);
  geometry.setAttribute('position', attribute);
  const material = new PointsMaterial({
    size: 0.26,
    color: '#fff27a',
    transparent: true,
    fog: false,
  });
  const points = new Points(geometry, material);
  points.name = 'Sparks';
  points.frustumCulled = false;
  points.visible = false;
  let age = LIFE_MS;

  return {
    points,
    burst() {
      age = 0;
      points.visible = true;
    },
    update(dtMs, x, y, z) {
      if (!points.visible) return;
      age += dtMs;
      if (age >= LIFE_MS) {
        points.visible = false;
        return;
      }
      const k = age / LIFE_MS;
      const r = 0.5 + 1.3 * (1 - (1 - k) * (1 - k));
      for (let i = 0; i < COUNT; i++) {
        const a = (i / COUNT) * Math.PI * 2;
        positions[i * 3] = x + Math.cos(a) * r;
        positions[i * 3 + 1] = Math.max(0.05, y + 0.95 + Math.sin(a) * r);
        positions[i * 3 + 2] = z;
      }
      attribute.needsUpdate = true;
      material.opacity = 1 - k * k;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      points.removeFromParent();
    },
  };
}
