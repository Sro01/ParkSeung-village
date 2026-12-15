import type { BufferGeometry } from 'three';
import { Group, InstancedMesh, Mesh, MeshLambertMaterial, Object3D } from 'three';
import { createParts } from './parts';
import { laneX, type Course, type ObstacleKind } from './rules';

/** 한 종류가 한 화면에 동시에 보이는 최대 수(줄 간격 12m × 앞 110m ≈ 9줄 × 2칸) */
const CAPACITY = 24;
const PICKUP_CAPACITY = 8;
const VIEW_AHEAD = 110;
const VIEW_BEHIND = 8;
const PICKUP_HEIGHT = 0.95;
/** 폰 화면에서 멀리서도 알아보도록 조금 키운다(충돌 판정은 규칙이 따로 정한다) */
const OBSTACLE_SCALE = 1.15;

const KIND_ORDER: readonly ObstacleKind[] = ['pot', 'crate', 'bench'];

function potGeometry(): BufferGeometry {
  const p = createParts();
  p.cylinder(0, 0, 0, 0.42, 0.3, 0.62, '#d9794a');
  p.cylinder(0, 0.62, 0, 0.46, 0.46, 0.1, '#c4673c');
  p.blob(0, 1.0, 0, 0.42, '#4fae52');
  p.blob(0.22, 1.25, 0.05, 0.28, '#e9689a');
  p.blob(-0.2, 1.2, -0.06, 0.24, '#ffd23f');
  return p.build();
}

function crateGeometry(): BufferGeometry {
  const p = createParts();
  p.box(0, 0.42, 0, 0.9, 0.84, 0.9, '#b98550');
  p.box(0, 0.42, 0, 0.94, 0.12, 0.94, '#8d6338');
  p.box(0, 0.42, 0, 0.12, 0.88, 0.94, '#8d6338');
  p.box(0, 0.42, 0, 0.94, 0.88, 0.12, '#8d6338');
  return p.build();
}

function benchGeometry(): BufferGeometry {
  const p = createParts();
  p.box(0, 0.5, 0, 1.4, 0.1, 0.5, '#b07a42');
  p.box(0, 0.85, -0.22, 1.4, 0.4, 0.08, '#b07a42');
  for (const x of [-0.6, 0.6]) p.box(x, 0.25, 0, 0.1, 0.5, 0.44, '#4d5560');
  return p.build();
}

/** 북어: 납작하고 길쭉한 마른 생선(몸통·머리·지느러미·꼬리·눈) */
export function bugeoGeometry(): BufferGeometry {
  const p = createParts();
  p.box(0, 0, 0, 0.2, 0.1, 0.56, '#e6c98e');
  p.box(0, 0.052, -0.02, 0.13, 0.01, 0.34, '#f4e4b4');
  p.box(0, 0.005, 0.36, 0.22, 0.13, 0.2, '#cfa564');
  p.box(0, -0.01, 0.5, 0.14, 0.07, 0.1, '#cfa564');
  p.box(0, 0.085, 0.02, 0.02, 0.07, 0.26, '#d9b676');
  p.box(0.07, 0, -0.4, 0.12, 0.025, 0.24, '#d9b676', 0.45);
  p.box(-0.07, 0, -0.4, 0.12, 0.025, 0.24, '#d9b676', -0.45);
  p.box(0.115, 0.035, 0.4, 0.03, 0.04, 0.04, '#222222');
  p.box(-0.115, 0.035, 0.4, 0.03, 0.04, 0.04, '#222222');
  return p.build();
}

export interface ObstacleLayer {
  readonly root: Group;
  /** 날아가는 북어 한 마리(처음엔 숨김). 위치는 부르는 쪽이 정한다 */
  readonly thrown: Mesh;
  /** 달린 거리 기준으로 보이는 장애물·북어를 다시 배치한다. 새 객체를 만들지 않는다 */
  update(distance: number, timeSec: number): void;
  dispose(): void;
}

export function createObstacleLayer(course: Course): ObstacleLayer {
  const material = new MeshLambertMaterial({ vertexColors: true });
  const geometries: Record<ObstacleKind, BufferGeometry> = {
    pot: potGeometry(),
    crate: crateGeometry(),
    bench: benchGeometry(),
  };
  const bugeo = bugeoGeometry();
  const root = new Group();
  root.name = 'Flee366Obstacles';

  const meshes: Record<ObstacleKind, InstancedMesh> = {
    pot: new InstancedMesh(geometries.pot, material, CAPACITY),
    crate: new InstancedMesh(geometries.crate, material, CAPACITY),
    bench: new InstancedMesh(geometries.bench, material, CAPACITY),
  };
  const pickupMesh = new InstancedMesh(bugeo, material, PICKUP_CAPACITY);
  const all = [...KIND_ORDER.map((k) => meshes[k]), pickupMesh];
  for (const m of all) {
    // 인스턴스가 움직이므로 처음 계산된 경계로 잘라내지 않는다
    m.frustumCulled = false;
    m.count = 0;
    root.add(m);
  }
  const thrown = new Mesh(bugeo, material);
  thrown.name = 'ThrownBugeo';
  thrown.scale.setScalar(1.3);
  thrown.visible = false;
  root.add(thrown);

  const dummy = new Object3D();
  const counts: Record<ObstacleKind, number> = { pot: 0, crate: 0, bench: 0 };
  let firstRow = 0;
  let firstPickup = 0;

  return {
    root,
    thrown,
    update(distance, timeSec) {
      const { rows, pickups } = course;
      while (firstRow < rows.length && (rows[firstRow]?.d ?? 0) < distance - VIEW_BEHIND)
        firstRow++;
      while (
        firstPickup < pickups.length &&
        (pickups[firstPickup]?.d ?? 0) < distance - VIEW_BEHIND
      )
        firstPickup++;
      counts.pot = counts.crate = counts.bench = 0;

      for (let i = firstRow; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row.d > distance + VIEW_AHEAD) break;
        for (let lane = 0; lane < 3; lane++) {
          const kind = row.kinds[lane];
          if (!kind || row.hit[lane] || counts[kind] >= CAPACITY) continue;
          dummy.position.set(laneX(lane), 0, -row.d);
          // 줄마다 조금씩 비틀어 똑같이 찍은 느낌을 줄인다
          dummy.rotation.set(0, (((i * 7 + lane * 3) % 9) - 4) * 0.06, 0);
          dummy.scale.setScalar(OBSTACLE_SCALE);
          dummy.updateMatrix();
          meshes[kind].setMatrixAt(counts[kind]++, dummy.matrix);
        }
      }
      for (const kind of KIND_ORDER) {
        meshes[kind].count = counts[kind];
        meshes[kind].instanceMatrix.needsUpdate = true;
      }

      let n = 0;
      for (let i = firstPickup; i < pickups.length && n < PICKUP_CAPACITY; i++) {
        const p = pickups[i];
        if (!p || p.d > distance + VIEW_AHEAD) break;
        if (p.taken) continue;
        dummy.position.set(laneX(p.lane), PICKUP_HEIGHT + Math.sin(timeSec * 4 + p.d) * 0.08, -p.d);
        dummy.rotation.set(0, timeSec * 2.4 + p.d, 0);
        dummy.scale.setScalar(1.5);
        dummy.updateMatrix();
        pickupMesh.setMatrixAt(n++, dummy.matrix);
      }
      pickupMesh.count = n;
      pickupMesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      for (const m of all) m.dispose();
      for (const g of [...Object.values(geometries), bugeo]) g.dispose();
      material.dispose();
      root.removeFromParent();
    },
  };
}
