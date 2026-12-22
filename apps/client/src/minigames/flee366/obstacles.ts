import type { BufferGeometry } from 'three';
import { Group, InstancedMesh, Mesh, MeshLambertMaterial, Object3D } from 'three';
import { LANES, laneX, obstacleX, type Course } from './course';
import { createParts } from './parts';
import { OBSTACLE_KINDS, type ObstacleKind } from './patterns';

/** 한 종류가 한 화면에 동시에 보이는 최대 수. 모자라면 안 보이는 장애물에 걸리므로 테스트가 지킨다 */
export const OBSTACLE_CAPACITY = 40;
const PICKUP_CAPACITY = 8;
export const VIEW_AHEAD = 110;
export const VIEW_BEHIND = 8;
const PICKUP_HEIGHT = 0.95;
/** 자전거가 갈 방향 화살표는 자전거보다 이만큼(m) 앞 길바닥에 그린다 */
const ARROW_AHEAD = 1.8;

type Parts = ReturnType<typeof createParts>;

// 색으로 할 일을 구별한다: 주황·노랑 = 점프, 분홍 = 슬라이드, 파랑 = 비키기
const JUMP_COLORS = { main: '#ff9d2e', dark: '#c9651b', light: '#ffd23f', mark: '#5a1f00' };
const SLIDE_COLORS = { main: '#ff4f93', light: '#ffd1e3' };
const DODGE_COLORS = { main: '#2f7bff', dark: '#1d4fb5', light: '#e8f1ff' };

/** 앞면에 붙는 꺾쇠. up이면 ^, 아니면 v */
function chevron(
  p: Parts,
  x: number,
  y: number,
  z: number,
  up: boolean,
  size: number,
  color: string,
) {
  const tilt = (up ? 1 : -1) * (Math.PI / 4);
  const dx = size * 0.32;
  p.box(x - dx, y, z, size, size * 0.36, 0.03, color, 0, tilt);
  p.box(x + dx, y, z, size, size * 0.36, 0.03, color, 0, -tilt);
}

function potGeometry(): BufferGeometry {
  const p = createParts();
  p.box(0, 0.19, 0, 1.44, 0.38, 0.56, JUMP_COLORS.main);
  p.box(0, 0.36, 0, 1.5, 0.06, 0.62, JUMP_COLORS.dark);
  for (const x of [-0.5, -0.17, 0.17, 0.5]) p.blob(x, 0.39, 0, 0.13, '#4fae52');
  for (const x of [-0.34, 0, 0.34]) p.blob(x, 0.42, 0.06, 0.12, JUMP_COLORS.light);
  for (const x of [-0.42, 0.42]) chevron(p, x, 0.17, 0.3, true, 0.32, JUMP_COLORS.mark);
  return p.build();
}

function crateGeometry(): BufferGeometry {
  const p = createParts();
  for (const x of [-0.36, 0.36]) {
    p.box(x, 0.24, 0, 0.7, 0.48, 0.68, JUMP_COLORS.main);
    p.box(x, 0.46, 0, 0.72, 0.05, 0.72, JUMP_COLORS.light);
    chevron(p, x, 0.23, 0.36, true, 0.38, JUMP_COLORS.mark);
  }
  return p.build();
}

/** 파라솔 벤치: 키가 커서 넘지도, 밑으로 지나지도 못한다 */
function benchGeometry(): BufferGeometry {
  const p = createParts();
  p.box(0, 0.5, 0.05, 1.4, 0.1, 0.5, DODGE_COLORS.light);
  p.box(0, 0.86, -0.2, 1.4, 0.5, 0.08, DODGE_COLORS.main);
  p.box(0, 0.25, 0, 1.3, 0.42, 0.36, DODGE_COLORS.dark);
  p.cylinder(0, 0.5, -0.05, 0.05, 0.05, 1.5, '#f2f2f2');
  p.cone(0, 1.75, -0.05, 0.95, 0.5, DODGE_COLORS.main, 8);
  p.cylinder(0, 1.68, -0.05, 0.95, 0.95, 0.08, DODGE_COLORS.light);
  return p.build();
}

/** 기둥 사이에 높이 걸린 현수막. 아래가 1.15m 비어 있다 */
function bannerGeometry(): BufferGeometry {
  const p = createParts();
  for (const x of [-0.86, 0.86]) p.box(x, 0.9, 0, 0.08, 1.8, 0.08, '#f2f2f2');
  p.box(0, 1.43, 0, 1.68, 0.56, 0.06, SLIDE_COLORS.main);
  p.box(0, 1.19, 0.01, 1.68, 0.08, 0.07, SLIDE_COLORS.light);
  p.box(0, 1.67, 0.01, 1.68, 0.08, 0.07, SLIDE_COLORS.light);
  for (const x of [-0.45, 0.45]) chevron(p, x, 1.43, 0.05, false, 0.34, '#ffffff');
  return p.build();
}

/** +x로 달리는 자전거와 주민 */
function bikeGeometry(): BufferGeometry {
  const p = createParts();
  for (const x of [-0.5, 0.5]) {
    // 얇은 상자를 돌려 겹쳐 둥근 바퀴로 보이게 한다
    for (let i = 0; i < 4; i++)
      p.box(x, 0.34, 0, 0.68, 0.28, 0.07, '#20242e', 0, (i * Math.PI) / 4);
    p.box(x, 0.34, 0, 0.2, 0.2, 0.1, '#f2f2f2', 0, Math.PI / 4);
  }
  p.box(0, 0.58, 0, 0.9, 0.08, 0.08, DODGE_COLORS.main);
  p.box(-0.2, 0.68, 0, 0.08, 0.36, 0.08, DODGE_COLORS.main);
  p.box(0.42, 0.72, 0, 0.08, 0.6, 0.08, DODGE_COLORS.main);
  p.box(0.42, 1.0, 0, 0.1, 0.06, 0.5, '#20242e');
  p.box(-0.04, 0.72, 0, 0.16, 0.5, 0.34, DODGE_COLORS.dark, 0, 0.5);
  p.box(-0.08, 1.2, 0, 0.32, 0.6, 0.42, DODGE_COLORS.main, 0, -0.25);
  p.box(0.2, 1.18, 0, 0.5, 0.1, 0.5, DODGE_COLORS.main, 0, -0.4);
  p.blob(0.06, 1.66, 0, 0.21, '#ffd9b8');
  p.blob(0.03, 1.77, 0, 0.22, DODGE_COLORS.light);
  // 머리 위에 세운 꺾쇠: 길바닥 화살표가 납작해 보이는 먼 거리에서도 갈 방향이 읽힌다
  for (const x of [-0.35, 0.15]) {
    for (const side of [-1, 1]) {
      const tilt = (-side * Math.PI) / 4;
      p.box(x, 2.42 + side * 0.2, 0, 0.68, 0.32, 0.06, '#ffffff', 0, tilt);
      p.box(x, 2.42 + side * 0.2, 0, 0.58, 0.2, 0.1, DODGE_COLORS.main, 0, tilt);
    }
  }
  return p.build();
}

/** 자전거가 건너갈 쪽(+x)을 가리키는 길바닥 꺾쇠 셋. 카메라가 낮아 앞뒤로 길게 그려야 보인다 */
function arrowGeometry(): BufferGeometry {
  const p = createParts();
  for (const x of [-0.7, 0, 0.7]) {
    // 흰 테두리 위에 진한 파랑: 회색 길 위에서 멀리서도 읽힌다
    for (const side of [-1, 1]) {
      const turn = (side * Math.PI) / 4;
      p.box(x, 0.02, side * 0.52, 1.6, 0.02, 0.5, '#ffffff', turn);
      p.box(x, 0.04, side * 0.52, 1.42, 0.02, 0.28, DODGE_COLORS.main, turn);
    }
  }
  return p.build();
}

/** 먹는 씅질이 머리 위 말풍선(북어 그림) */
function bubbleGeometry(): BufferGeometry {
  const p = createParts();
  p.box(0, 0, 0, 1.0, 0.5, 0.06, '#ffffff');
  p.box(0, 0, 0, 0.86, 0.64, 0.06, '#ffffff');
  p.box(-0.1, -0.36, 0, 0.16, 0.16, 0.06, '#ffffff', 0, Math.PI / 4);
  p.box(-0.04, 0, 0.05, 0.46, 0.2, 0.04, '#cfa564');
  p.box(-0.28, 0, 0.05, 0.16, 0.16, 0.04, '#cfa564', 0, Math.PI / 4);
  p.box(0.27, 0.07, 0.05, 0.22, 0.09, 0.04, '#b98a48', 0, 0.6);
  p.box(0.27, -0.07, 0.05, 0.22, 0.09, 0.04, '#b98a48', 0, -0.6);
  p.box(-0.24, 0.03, 0.08, 0.05, 0.05, 0.03, '#222222');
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

/** 종류마다 모양 하나. 종류를 더하면 여기를 채워야 타입이 통과한다 */
const SHAPES: Readonly<Record<ObstacleKind, () => BufferGeometry>> = {
  pot: potGeometry,
  crate: crateGeometry,
  bench: benchGeometry,
  banner: bannerGeometry,
  bike: bikeGeometry,
};

const perKind = <T>(make: (kind: ObstacleKind) => T) =>
  Object.fromEntries(OBSTACLE_KINDS.map((k) => [k, make(k)])) as Record<ObstacleKind, T>;

export interface ObstacleLayer {
  readonly root: Group;
  /** 날아가는 북어 한 마리(처음엔 숨김). 위치는 부르는 쪽이 정한다 */
  readonly thrown: Mesh;
  /** 먹는 중 말풍선(처음엔 숨김). 위치는 부르는 쪽이 정한다 */
  readonly bubble: Mesh;
  /** 달린 거리 기준으로 보이는 장애물·북어를 다시 배치한다. 새 객체를 만들지 않는다 */
  update(distance: number, timeSec: number): void;
  dispose(): void;
}

export function createObstacleLayer(course: Course): ObstacleLayer {
  const material = new MeshLambertMaterial({ vertexColors: true });
  const geometries = perKind((kind) => SHAPES[kind]());
  const arrow = arrowGeometry();
  const bubbleShape = bubbleGeometry();
  const bugeo = bugeoGeometry();
  const root = new Group();
  root.name = 'Flee366Obstacles';

  const meshes = perKind(
    (kind) => new InstancedMesh(geometries[kind], material, OBSTACLE_CAPACITY),
  );
  const arrowMesh = new InstancedMesh(arrow, material, OBSTACLE_CAPACITY);
  const pickupMesh = new InstancedMesh(bugeo, material, PICKUP_CAPACITY);
  const all = [...OBSTACLE_KINDS.map((k) => meshes[k]), arrowMesh, pickupMesh];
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
  const bubble = new Mesh(bubbleShape, material);
  bubble.name = 'EatBubble';
  bubble.visible = false;
  root.add(thrown, bubble);

  const dummy = new Object3D();
  const counts = perKind(() => 0);
  let firstRow = 0;
  let firstPickup = 0;

  return {
    root,
    thrown,
    bubble,
    update(distance, timeSec) {
      const { rows, pickups } = course;
      while (firstRow < rows.length && (rows[firstRow]?.d ?? 0) < distance - VIEW_BEHIND)
        firstRow++;
      while (
        firstPickup < pickups.length &&
        (pickups[firstPickup]?.d ?? 0) < distance - VIEW_BEHIND
      )
        firstPickup++;
      for (const kind of OBSTACLE_KINDS) counts[kind] = 0;
      let arrows = 0;

      for (let i = firstRow; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row.d > distance + VIEW_AHEAD) break;
        // 오른쪽(+x)으로 건너는 자전거는 0, 왼쪽이면 반대로 돌린다
        const heading = row.moving && row.moving.to < row.moving.from ? Math.PI : 0;
        for (const lane of LANES) {
          const kind = row.kinds[lane];
          if (!kind || row.hit[lane] || counts[kind] >= OBSTACLE_CAPACITY) continue;
          dummy.position.set(obstacleX(row, lane, distance), 0, -row.d);
          dummy.rotation.set(0, kind === 'bike' ? heading : 0, 0);
          dummy.scale.setScalar(1);
          dummy.updateMatrix();
          meshes[kind].setMatrixAt(counts[kind]++, dummy.matrix);
        }
        if (!row.moving || arrows >= OBSTACLE_CAPACITY) continue;
        dummy.position.set(
          (laneX(row.moving.from) + laneX(row.moving.to)) / 2,
          0,
          -row.d + ARROW_AHEAD,
        );
        dummy.rotation.set(0, heading, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        arrowMesh.setMatrixAt(arrows++, dummy.matrix);
      }
      for (const kind of OBSTACLE_KINDS) {
        meshes[kind].count = counts[kind];
        meshes[kind].instanceMatrix.needsUpdate = true;
      }
      arrowMesh.count = arrows;
      arrowMesh.instanceMatrix.needsUpdate = true;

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
      for (const g of [...Object.values(geometries), arrow, bubbleShape, bugeo]) g.dispose();
      material.dispose();
      root.removeFromParent();
    },
  };
}
