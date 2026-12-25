import { DROP_GAP_M } from '@psv/game-core';
import { groundHeight, type MapDef } from '@psv/shared';
import { InstancedMesh, Matrix4, MeshLambertMaterial, Quaternion, Vector3 } from 'three';
import { ShapeKit } from '../../home/shapeKit';
import { snowBall } from './snowmanModel';

const CAPACITY = 24;
const GROW_TAU_MS = 120;

interface Rolling {
  x: number;
  z: number;
  radius: number;
  turn: Quaternion;
  fresh: boolean;
}

export interface RollingBalls {
  readonly mesh: InstancedMesh;
  begin(): void;
  /** 그 주민이 앞에 굴리는 덩이. roll = 서버가 아는 반지름 */
  add(id: string, x: number, z: number, ry: number, roll: number, dtMs: number): void;
  end(): void;
  dispose(): void;
}

/** 주민들이 굴리는 눈덩이. 모두 드로우콜 하나로 그리고, 움직인 만큼 구른다 */
export function createRollingBalls(map: MapDef): RollingBalls {
  const kit = new ShapeKit();
  snowBall(kit, 1, 0);
  const material = new MeshLambertMaterial({ vertexColors: true });
  const mesh = new InstancedMesh(kit.build(), material, CAPACITY);
  mesh.name = 'RollingBalls';
  mesh.frustumCulled = false;
  mesh.visible = false;
  const rolling = new Map<string, Rolling>();
  const m = new Matrix4();
  const p = new Vector3();
  const s = new Vector3();
  const axis = new Vector3();
  const step = new Quaternion();
  let n = 0;

  return {
    mesh,
    begin() {
      n = 0;
      for (const r of rolling.values()) r.fresh = false;
    },
    add(id, fromX, fromZ, ry, roll, dt) {
      if (n >= CAPACITY) return;
      let r = rolling.get(id);
      const radius = r ? r.radius + (roll - r.radius) * (1 - Math.exp(-dt / GROW_TAU_MS)) : roll;
      const ahead = DROP_GAP_M + radius;
      const x = fromX + Math.sin(ry) * ahead;
      const z = fromZ + Math.cos(ry) * ahead;
      if (!r) {
        r = { x, z, radius, turn: new Quaternion(), fresh: true };
        rolling.set(id, r);
      }
      const dx = x - r.x;
      const dz = z - r.z;
      const d = Math.hypot(dx, dz);
      if (d > 1e-5) {
        axis.set(dz / d, 0, -dx / d);
        r.turn.premultiply(step.setFromAxisAngle(axis, d / radius)).normalize();
      }
      r.x = x;
      r.z = z;
      r.radius = radius;
      r.fresh = true;
      p.set(x, groundHeight(map, r) + radius * 0.94, z);
      mesh.setMatrixAt(n++, m.compose(p, r.turn, s.setScalar(radius)));
    },
    end() {
      for (const [id, r] of rolling) if (!r.fresh) rolling.delete(id);
      mesh.count = n;
      mesh.visible = n > 0;
      if (n > 0) mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      mesh.geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
