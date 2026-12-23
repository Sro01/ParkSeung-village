import { Group, Matrix4, Mesh, Vector3, type Material } from 'three';
import { groundHeight, PROP_SEATS, SWING_PIVOT_Y, type MapDef } from '@psv/shared';
import type { GLTF } from '../assets';

/** 지금 흔들린 그네 좌석 */
export interface SwingSeatPose {
  /** 앉는 면 가운데의 맵 좌표 */
  x: number;
  y: number;
  z: number;
  /** 그네 로컬 x축 회전(three.js rotation.x, 순서 YXZ). 양수면 좌석이 뒤(로컬 -z)로 올라간 것 */
  tilt: number;
}

export interface Swings {
  readonly root: Group;
  setRiders(keys: ReadonlySet<string>): void;
  seat(key: string, out: SwingSeatPose): boolean;
  update(dtMs: number): void;
}

/** 자리 가운데에서 줄까지의 거리(소품 glb와 같다) */
export const SWING_ROPE_X = 0.4;

const SWING_ANGLE = 0.36;
// 탄 뒤 커지고 내린 뒤 잦아드는 빠르기
const RISE_TAU_MS = 1800;
const REST_TAU_MS = 1400;
const STILL_ANGLE = 0.004;

interface Seat {
  mesh: Mesh;
  /** 줄이 매달린 점 */
  pivot: Vector3;
  rotY: number;
  /** 앉는 면까지의 줄 길이 */
  length: number;
  /** 흔들림의 각속도(rad/ms) */
  omega: number;
  size: number;
  phase: number;
  tilt: number;
  /** 소품 → 맵, 소품의 축까지 */
  toPivot: Matrix4;
  /** 축 기준으로 놓인 모델 */
  fromPivot: Matrix4;
}

/** 그네의 앉는 판과 줄(glb의 swing_seat0·1). 틀은 다른 소품과 함께 그리고 이것만 흔든다 */
export function createSwings(map: MapDef, gltf: GLTF, material: Material): Swings {
  const root = new Group();
  root.name = 'Swings';
  const seats = new Map<string, Seat>();
  map.props.forEach((prop, index) => {
    if (prop.kind !== 'swing') return;
    (PROP_SEATS.swing ?? []).forEach((s, i) => {
      const node = gltf.scene.getObjectByName(`swing_seat${i}`);
      if (!(node instanceof Mesh)) return;
      node.updateMatrix();
      const mesh = new Mesh(node.geometry, material);
      mesh.name = node.name;
      mesh.matrixAutoUpdate = false;
      const place = new Matrix4()
        .makeRotationY(prop.rotY)
        .setPosition(prop.at.x, groundHeight(map, prop.at), prop.at.z);
      const local = new Vector3(s.x, SWING_PIVOT_Y, s.z);
      const length = SWING_PIVOT_Y - s.y;
      const seat: Seat = {
        mesh,
        pivot: local.clone().applyMatrix4(place),
        rotY: prop.rotY,
        length,
        omega: Math.sqrt(9.8 / length) / 1000,
        size: 0,
        phase: 0,
        tilt: 0,
        toPivot: place.clone().multiply(new Matrix4().setPosition(local)),
        fromPivot: new Matrix4().setPosition(local.negate()).multiply(node.matrix),
      };
      hang(seat);
      seats.set(`prop:${index}:${i}`, seat);
      root.add(mesh);
    });
  });
  let riders: ReadonlySet<string> = new Set();

  return {
    root,
    setRiders(keys) {
      riders = new Set(keys);
    },
    seat(key, out) {
      const s = seats.get(key);
      if (!s) return false;
      const back = Math.sin(s.tilt) * s.length;
      out.x = s.pivot.x - Math.sin(s.rotY) * back;
      out.y = s.pivot.y - Math.cos(s.tilt) * s.length;
      out.z = s.pivot.z - Math.cos(s.rotY) * back;
      out.tilt = s.tilt;
      return true;
    },
    update(dtMs) {
      for (const [key, s] of seats) {
        const ridden = riders.has(key);
        if (!ridden && s.size === 0) continue;
        const goal = ridden ? SWING_ANGLE : 0;
        s.size += (goal - s.size) * (1 - Math.exp(-dtMs / (ridden ? RISE_TAU_MS : REST_TAU_MS)));
        s.phase += dtMs * s.omega;
        if (!ridden && s.size < STILL_ANGLE) s.size = s.phase = 0;
        s.tilt = s.size * Math.sin(s.phase);
        hang(s);
      }
    },
  };
}

const swung = new Matrix4();

function hang(s: Seat): void {
  swung.makeRotationX(s.tilt);
  s.mesh.matrix.copy(s.toPivot).multiply(swung).multiply(s.fromPivot);
  s.mesh.matrixWorldNeedsUpdate = true;
}
