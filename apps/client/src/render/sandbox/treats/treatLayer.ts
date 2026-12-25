import { roastAfter, treatInReach, type TreatSpots } from '@psv/game-core';
import {
  CHANNEL_CAPACITY,
  COCOA_SIPS,
  groundHeight,
  type MapDef,
  type TreatKind,
} from '@psv/shared';
import {
  Color,
  Group,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three';
import { crunch, fireCrackle, sip } from '@/audio/audio';
import type { PlayerView, RoomHandle } from '@/net/room';
import type { ResidentView } from '../avatars';
import { disposeObject } from '../../dispose';
import { wrapAngle } from '../sandboxRules';
import { createHoldingArm, type HoldingArm, type HoldPose } from './holdingArm';
import { roastColor, roastFlame, roastPuff, roastSmoke } from './roastLook';
import {
  flameGeometry,
  marshmallowGeometry,
  MUG_RIM_Y,
  mugGeometry,
  puffGeometry,
  STICK_LENGTH,
  stickGeometry,
  toppingGeometry,
} from './treatModels';

export interface TreatLayer {
  readonly root: Group;
  /** 주민 뷰를 모두 갱신한 뒤 매 프레임 부른다 */
  update(dtMs: number, selfId: string | null): void;
  dispose(): void;
}

interface Holder {
  view: ResidentView;
  arm: HoldingArm | null;
  /** 화면에서 들고 있는 것. 마지막 한 입은 서버가 치운 뒤에도 다 먹을 때까지 남는다 */
  kind: TreatKind | null;
  /** 화면의 treatLevel(서버 값 사이를 잇는다) */
  level: number;
  /** 입에 대고 있는 시간. 음수면 먹는 중이 아니다 */
  biteMs: number;
  yaw: number;
  pitch: number;
  /** 김·불꽃이 여럿 겹쳐 같이 움직이지 않게 */
  phase: number;
}

const BITE_MS = { marshmallow: 760, cocoa: 900 } as const;
// 먹는 시간 가운데 이만큼 지나면 마시멜로가 입으로 사라진다
const BITE_GONE = 0.55;
// 서버 값은 굽기 틱과 패치만큼 늦게 온다
const ROAST_LAG_MS = 220;
const LEVEL_TAU_MS = 450;
// 이만큼까지는 서버보다 앞서 있어도 되돌리지 않고 기다린다(색이 거꾸로 가지 않게)
const LEVEL_AHEAD = 4;
const AIM_TAU_MS = 140;
const AIM_MAX_YAW = 1.15;
const FLAME_Y = 0.75;
// 폰에서 색이 읽히게 실제보다 크게 그린다
const MALLOW_SCALE = 1.3;
const MUG_SCALE = 1.4;
const PUFFS = 3;
const PUFF_MS = 1500;
// 베어 물 때 보이는 꼬치 길이(비율)
const BITE_STICK = 0.4;
const STEAM = new Color('#ffffff');
const SMOKE = new Color('#5b5552');
const FORWARD = new Vector3(0, 0, 1);

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const smooth = (t: number) => t * t * (3 - 2 * t);
/** 입으로 가져갔다가(0→1) 내린다 */
const toMouth = (t: number) => smooth(clamp(Math.min(t / 0.35, (1 - t) / 0.25), 0, 1));

/** 주민들이 손에 든 마시멜로 꼬치와 핫초코, 모닥불 소리. 모두 인스턴싱이라 몇 명이 들어도 드로우콜은 최대 6번이다 */
export function createTreatLayer(
  map: MapDef,
  spots: TreatSpots,
  handle: RoomHandle,
  viewOf: (id: string) => ResidentView | undefined,
  /** 내 마시멜로의 구워진 정도(매 프레임) */
  drawRoast: (level: number) => void,
): TreatLayer {
  const root = new Group();
  root.name = 'Treats';
  const instanced = (geometry: BufferGeometry, material: Material, capacity: number) => {
    const mesh = new InstancedMesh(geometry, material, capacity);
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.visible = false;
    root.add(mesh);
    return mesh;
  };
  const wood = new MeshLambertMaterial({ color: '#9a6a3c' });
  const plain = new MeshLambertMaterial();
  const colored = new MeshLambertMaterial({ vertexColors: true });
  const sticks = instanced(stickGeometry(), wood, CHANNEL_CAPACITY);
  const mallows = instanced(marshmallowGeometry(), plain, CHANNEL_CAPACITY);
  const mugs = instanced(mugGeometry(), colored, CHANNEL_CAPACITY);
  const toppings = instanced(toppingGeometry(), colored, CHANNEL_CAPACITY);
  const flames = instanced(
    flameGeometry(),
    new MeshBasicMaterial({ vertexColors: true }),
    CHANNEL_CAPACITY,
  );
  const puffs = instanced(
    puffGeometry(),
    new MeshBasicMaterial({ transparent: true, opacity: 0.32, depthWrite: false }),
    CHANNEL_CAPACITY * PUFFS,
  );
  const meshes = [sticks, mallows, mugs, toppings, flames, puffs];

  const fireY = groundHeight(map, spots.fire) + FLAME_Y;
  const holders = new Map<string, Holder>();
  let clock = 0;
  let frameMs = 0;
  let nextCrackle = 0;
  let selfId: string | null = null;

  // 프레임마다 새로 만들지 않고 고쳐 쓴다
  const matrix = new Matrix4();
  const hand = new Vector3();
  const mouth = new Vector3();
  const tip = new Vector3();
  const dir = new Vector3();
  const at = new Vector3();
  const size = new Vector3();
  const turn = new Quaternion();
  const upright = new Quaternion();
  const tilt = new Quaternion();
  const RIGHT = new Vector3(1, 0, 0);
  const UP = new Vector3(0, 1, 0);
  const color = new Color();

  const put = (mesh: InstancedMesh, p: Vector3, q: Quaternion, s: Vector3, tint?: Color) => {
    if (mesh.count >= mesh.instanceMatrix.count) return;
    mesh.setMatrixAt(mesh.count, matrix.compose(p, q, s));
    if (tint) mesh.setColorAt(mesh.count, tint);
    mesh.count++;
  };

  /** 김이나 연기 몇 덩이가 피어오르며 사라진다 */
  const rise = (from: Vector3, radius: number, amount: number, tint: Color, phase: number) => {
    for (let i = 0; i < PUFFS; i++) {
      const t = (clock / PUFF_MS + phase + i / PUFFS) % 1;
      const sway = Math.sin(t * 5 + phase * 40 + i * 2);
      at.set(
        from.x + sway * radius,
        from.y + t * 0.42,
        from.z + Math.cos(t * 4 + i) * radius * 0.5,
      );
      put(puffs, at, upright, size.setScalar(radius * amount * Math.sin(Math.PI * t) * 1.3), tint);
    }
  };

  const drawMarshmallow = (h: Holder, bite: number) => {
    const { position, rotation } = h.view.root;
    const roasting = treatInReach(spots, 'marshmallow', position);
    const dx = spots.fire.x - hand.x;
    const dz = spots.fire.z - hand.z;
    const yaw = roasting
      ? clamp(wrapAngle(Math.atan2(dx, dz) - rotation.y), -AIM_MAX_YAW, AIM_MAX_YAW)
      : 0.2;
    const pitch = roasting
      ? clamp(Math.atan2(fireY - hand.y, Math.hypot(dx, dz)), -0.45, 0.2)
      : 0.95;
    const k = 1 - Math.exp(-frameMs / AIM_TAU_MS);
    h.yaw += (yaw - h.yaw) * k;
    h.pitch += (pitch - h.pitch) * k;
    const flat = Math.cos(h.pitch);
    const ry = rotation.y + h.yaw;
    dir.set(Math.sin(ry) * flat, Math.sin(h.pitch), Math.cos(ry) * flat);
    tip.copy(hand).addScaledVector(dir, STICK_LENGTH);
    if (bite > 0) {
      const head = h.view.root.getObjectByName('B_Head');
      if (head) {
        head.updateWorldMatrix(true, false);
        mouth.set(0, 0.1, 0.27).applyMatrix4(head.matrixWorld);
        tip.lerp(mouth, bite);
        dir.copy(tip).sub(hand).normalize();
      }
    }
    turn.setFromUnitVectors(FORWARD, dir);
    // 입으로 가져오면 손이 끝에 가까워진다. 남는 꼬치가 팔뚝을 뚫지 않게 그만큼 짧게 그린다
    const length = 1 - (1 - BITE_STICK) * bite;
    at.copy(tip).addScaledVector(dir, -STICK_LENGTH * length);
    put(sticks, at, turn, size.set(1, 1, length));
    if (h.biteMs > BITE_MS.marshmallow * BITE_GONE) return;
    tip.addScaledVector(dir, -0.05);
    put(
      mallows,
      tip,
      turn,
      size.setScalar(MALLOW_SCALE * roastPuff(h.level)),
      roastColor(h.level, color),
    );
    const smoke = roastSmoke(h.level);
    if (smoke > 0) rise(tip, 0.075, smoke, SMOKE, h.phase);
    const flame = roastFlame(h.level);
    if (flame > 0) {
      const flicker = 1 + 0.18 * Math.sin(clock / 47 + h.phase * 30);
      put(
        flames,
        tip,
        upright,
        size.set(flame, flame * flicker, flame).multiplyScalar(MALLOW_SCALE),
      );
    }
  };

  const drawCocoa = (h: Holder, bite: number) => {
    turn.setFromAxisAngle(UP, h.view.root.rotation.y);
    turn.multiply(tilt.setFromAxisAngle(RIGHT, -0.75 * bite));
    // 손잡이가 손에 오게 몸 안쪽으로 민다
    at.set(-0.17, -0.1, 0.03).applyQuaternion(turn).add(hand);
    put(mugs, at, turn, size.setScalar(MUG_SCALE));
    const full = clamp(h.level / COCOA_SIPS, 0, 1);
    if (full > 0.02) {
      const y = MUG_SCALE * MUG_RIM_Y * (0.25 + 0.68 * full);
      tip.set(0, y, 0).applyQuaternion(turn).add(at);
      put(toppings, tip, turn, size.set(0.94, 0.35 + 0.65 * full, 0.94).multiplyScalar(MUG_SCALE));
    }
    if (bite === 0) {
      tip.copy(at);
      tip.y += MUG_SCALE * MUG_RIM_Y + 0.06;
      rise(tip, 0.045, 0.5 + 0.5 * full, STEAM, h.phase);
    }
  };

  const follow = (h: Holder, server: number) => {
    if (h.kind === 'cocoa') {
      h.level += (server - h.level) * (1 - Math.exp(-frameMs / 200));
      return;
    }
    const roasting = treatInReach(spots, 'marshmallow', h.view.root.position);
    if (roasting) h.level = roastAfter(h.level, frameMs);
    const target = roasting ? roastAfter(server, ROAST_LAG_MS) : server;
    if (h.level > target && h.level - target < LEVEL_AHEAD) return;
    h.level += (target - h.level) * (1 - Math.exp(-frameMs / LEVEL_TAU_MS));
  };

  const poseOf = (h: Holder): HoldPose | null => {
    if (!h.kind || h.view.lying) return null;
    if (h.kind === 'cocoa') return h.biteMs >= 0 && h.biteMs < BITE_MS.cocoa * 0.75 ? 'sip' : 'mug';
    return h.biteMs >= 0 ? 'bite' : 'roast';
  };

  const visit = (p: PlayerView, id: string) => {
    const kind = (p.treat || null) as TreatKind | null;
    let h = holders.get(id);
    if (!h && !kind) return;
    const view = viewOf(id);
    if (!view) return;
    if (!h) {
      h = {
        view,
        arm: createHoldingArm(view.root),
        kind: null,
        level: 0,
        biteMs: -1,
        yaw: 0,
        pitch: 0.95,
        phase: Math.random(),
      };
      holders.set(id, h);
    }
    if (h.view !== view) {
      h.view = view;
      h.arm = createHoldingArm(view.root);
    }
    if (h.biteMs >= 0 && h.kind) {
      h.biteMs += frameMs;
      if (h.biteMs >= BITE_MS[h.kind]) h.biteMs = -1;
    }
    // 다 먹는 동작이 끝난 뒤에 서버의 빈손을 따른다
    if (h.biteMs < 0 && h.kind !== kind) {
      h.kind = kind;
      h.level = p.treatLevel ?? 0;
    } else if (h.kind && h.kind === kind) follow(h, p.treatLevel ?? 0);
    else if (h.kind === 'cocoa') follow(h, 0);

    const raised = h.arm?.update(poseOf(h), frameMs) ?? false;
    if (!h.kind) {
      if (!raised) holders.delete(id);
      return;
    }
    if (id === selfId && h.kind === 'marshmallow') drawRoast(h.level);
    if (!view.root.visible || view.lying || !h.arm) return;
    h.arm.hand(hand);
    const bite = h.biteMs < 0 ? 0 : toMouth(h.biteMs / BITE_MS[h.kind]);
    if (h.kind === 'marshmallow') drawMarshmallow(h, bite);
    else drawCocoa(h, bite);
  };

  const offEaten = handle.onEvent('treatEaten', ({ from, kind, level }) => {
    const h = holders.get(from);
    if (!h) return;
    h.kind = kind;
    h.biteMs = 0;
    if (kind === 'marshmallow') {
      h.level = level;
      crunch(level, h.view.root.position);
    } else sip(h.view.root.position);
  });

  return {
    root,
    update(dtMs, self) {
      frameMs = dtMs;
      clock += dtMs;
      selfId = self;
      for (const mesh of meshes) mesh.count = 0;
      const { players } = handle.state;
      players.forEach(visit);
      for (const id of holders.keys()) if (!players.get(id) || !viewOf(id)) holders.delete(id);
      for (const mesh of meshes) {
        mesh.visible = mesh.count > 0;
        if (!mesh.visible) continue;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
      nextCrackle -= dtMs;
      if (nextCrackle <= 0) {
        fireCrackle(spots.fire);
        nextCrackle = 70 + Math.random() * 380;
      }
    },
    dispose() {
      offEaten();
      holders.clear();
      disposeObject(root);
    },
  };
}
