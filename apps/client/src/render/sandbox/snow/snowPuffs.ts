import {
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  OctahedronGeometry,
  Quaternion,
  Vector3,
} from 'three';
import { NO_SHADOW_OPACITY } from '../noShadow';

const CAPACITY = 160;
const GRAVITY = 5;

export interface SnowPuffs {
  readonly mesh: InstancedMesh;
  /** 눈가루 n개를 퍼뜨린다. speed = 퍼지는 빠르기(m/s), size = 알갱이 반지름(m) */
  burst(x: number, y: number, z: number, n: number, speed: number, size: number): void;
  update(dtMs: number): void;
  dispose(): void;
}

// 밤에도 눈답게 보이도록 스스로 조금 빛난다
const SNOW_LOOK = { color: 0xffffff, emissive: 0x8fa6cc };

/** 눈가루 알갱이(꼬리·터짐·깨짐)를 모두 드로우콜 하나로 그린다. 상한을 넘으면 오래된 것부터 고쳐 쓴다. look을 주면 그 색의 먼지다 */
export function createSnowPuffs(look = SNOW_LOOK): SnowPuffs {
  const material = new MeshLambertMaterial({
    ...look,
    opacity: NO_SHADOW_OPACITY,
  });
  const mesh = new InstancedMesh(new OctahedronGeometry(1), material, CAPACITY);
  mesh.name = 'SnowPuffs';
  mesh.frustumCulled = false;
  mesh.visible = false;
  // 위치 3, 속도 3, 남은 수명, 처음 수명, 크기
  const data = new Float32Array(CAPACITY * 9);
  const m = new Matrix4();
  const q = new Quaternion();
  const p = new Vector3();
  const s = new Vector3();
  let head = 0;

  return {
    mesh,
    burst(x, y, z, n, speed, size) {
      for (let k = 0; k < n; k++) {
        const i = head * 9;
        head = (head + 1) % CAPACITY;
        const angle = Math.random() * Math.PI * 2;
        const flat = speed * (0.3 + Math.random() * 0.7);
        const life = 0.35 + Math.random() * 0.3;
        data[i] = x;
        data[i + 1] = y;
        data[i + 2] = z;
        data[i + 3] = Math.cos(angle) * flat;
        data[i + 4] = speed * (Math.random() * 0.9 - 0.1);
        data[i + 5] = Math.sin(angle) * flat;
        data[i + 6] = life;
        data[i + 7] = life;
        data[i + 8] = size * (0.6 + Math.random() * 0.8);
      }
      mesh.visible = true;
    },
    update(dtMs) {
      if (!mesh.visible) return;
      const dt = dtMs / 1000;
      let n = 0;
      for (let i = 0; i < data.length; i += 9) {
        const life = (data[i + 6] ?? 0) - dt;
        if (life <= 0) {
          data[i + 6] = 0;
          continue;
        }
        data[i + 6] = life;
        data[i + 4] = (data[i + 4] ?? 0) - GRAVITY * dt;
        for (let k = 0; k < 3; k++) data[i + k] = (data[i + k] ?? 0) + (data[i + 3 + k] ?? 0) * dt;
        p.fromArray(data, i);
        s.setScalar((data[i + 8] ?? 0) * Math.sqrt(life / (data[i + 7] ?? 1)));
        mesh.setMatrixAt(n++, m.compose(p, q, s));
      }
      mesh.count = n;
      mesh.visible = n > 0;
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      mesh.geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
