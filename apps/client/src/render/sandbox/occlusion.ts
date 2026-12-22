import {
  PROP_FOOTPRINTS,
  groundHeight,
  type MapDef,
  type MapProp,
  type PropKind,
} from '@psv/shared';
import { Box3, Matrix4, Ray, Vector3 } from 'three';

interface Point {
  x: number;
  y: number;
  z: number;
}

/**
 * 소품이 카메라와 내 캐릭터 사이에 왔을 때 하는 일. 새 소품 종류를 더하면 여기가 타입 오류로 알려 준다.
 * fade = 소품을 반투명하게(propFader), pull = 카메라를 그 앞으로 당긴다(createCameraOccluder),
 * ignore = 지형(계단)이거나 1m 이하라 그대로 둔다. 1.5m까지 당기면 카메라가 울타리보다 낮아져 캐릭터가 울타리 살 사이로 보인다
 */
export const PROP_CAMERA_BLOCK: Readonly<Record<PropKind, 'fade' | 'pull' | 'ignore'>> = {
  house_a: 'fade',
  house_b: 'fade',
  house_c: 'fade',
  tree: 'fade',
  pine: 'fade',
  gate_arch: 'fade',
  minigame_gate: 'fade',
  billboard: 'fade',
  sign_bugeo: 'fade',
  seungjil_statue: 'fade',
  pavilion: 'fade',
  slide_tower: 'fade',
  swing: 'fade',
  apt_101: 'fade',
  lamp: 'pull',
  bench: 'pull',
  sign_dong101: 'pull',
  sign_parkseung: 'pull',
  parking_car: 'pull',
  pillar: 'pull',
  statue: 'pull',
  monument: 'pull',
  hedge: 'pull',
  flowerbed_pink: 'pull',
  seesaw: 'pull',
  spring_rider: 'pull',
  exercise_walker: 'pull',
  exercise_twister: 'pull',
  exercise_pullup: 'pull',
  sandbox: 'ignore',
  stairs: 'ignore',
  fence: 'ignore',
  flowerbed: 'ignore',
  planter_blue: 'ignore',
};

const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) =>
  new Box3(new Vector3(x0, y0, z0), new Vector3(x1, y1, z1));

/** 발자국 상자 하나로는 안 맞는 소품의 실제 모양(소품 기준 좌표). 아치 밑이나 나뭇가지 아래로 보일 때는 가린 것이 아니다 */
const PROP_SHAPES: Partial<Record<PropKind, readonly Box3[]>> = {
  gate_arch: [
    box(-7, 2.7, -0.5, 7, 5.5, 0.5),
    box(-7, 0, -0.5, -6, 2.7, 0.5),
    box(6, 0, -0.5, 7, 2.7, 0.5),
  ],
  minigame_gate: [
    box(-1.5, 2.3, -0.45, 1.5, 3.2, 0.45),
    box(-1.5, 0, -0.45, -1.1, 2.3, 0.45),
    box(1.1, 0, -0.45, 1.5, 2.3, 0.45),
  ],
  // 몸통과 문 위 차양. 차양까지 한 상자로 묶으면 앞벽에 붙어 선 캐릭터가 상자 안에 들어간다
  house_c: [box(-3.5, 0, -3.5, 3.5, 7.5, 3.5), box(-0.9, 2.5, 3.5, 0.9, 2.7, 3.76)],
  apt_101: [box(-20.3, 0, -6.5, 20.3, 45, 6.5), box(-3, 2.9, 6.5, 3, 3.3, 8)],
  pavilion: [box(-3.3, 2.3, -2.8, 3.3, 3.6, 2.8)],
  tree: [box(-1.2, 1.6, -1.2, 1.2, 4.5, 1.2), box(-0.25, 0, -0.25, 0.25, 1.6, 0.25)],
  pine: [box(-1.2, 2, -1.2, 1.2, 7, 1.2), box(-0.25, 0, -0.25, 0.25, 2, 0.25)],
};

/** 발전도 장식(deco_N)이 시선을 가리는 모양. 빈 목록 = 작거나 납작해서 가리지 않는다. 장식은 모두 반투명으로 다룬다 */
export const DECORATION_SHAPES: Readonly<Record<string, readonly Box3[]>> = {
  deco_0: [box(-0.6, 0, -0.6, 0.6, 1.75, 0.6)],
  deco_1: [],
  deco_2: [box(-0.2, 3.4, -4.2, 0.2, 5.1, 4.2)],
  deco_3: [box(-0.1, 4, -0.25, 1.7, 5.8, 0.25)],
  deco_4: [],
  // 전광판 위에 얹힌 왕관: 전광판이 반투명해질 때 혼자 떠 보이지 않게 전광판까지 덮는다
  deco_5: [box(-0.5, 0, -4, 0.5, 7.7, 4)],
  deco_6: [box(-0.7, 0, -0.7, 0.7, 3.8, 0.7)],
  deco_7: [],
  deco_8: [box(-1.3, 0, -0.45, 1.55, 2.2, 0.45)],
  deco_9: [box(-0.87, 0, -0.6, 0.82, 2.95, 0.6)],
};

/** 맵에 놓인 소품이 시선을 가리는 상자들(월드 좌표) */
export function propShape(map: MapDef, prop: MapProp): Box3[] {
  const { w, d, h } = PROP_FOOTPRINTS[prop.kind];
  const local = PROP_SHAPES[prop.kind] ?? [box(-w / 2, 0, -d / 2, w / 2, h, d / 2)];
  const place = new Matrix4()
    .makeRotationY(prop.rotY)
    .setPosition(prop.at.x, groundHeight(map, prop.at), prop.at.z);
  return local.map((b) => b.clone().applyMatrix4(place));
}

const HEAD_Y = 1.5;
const CHEST_Y = 1;
const SHIN_Y = 0.4;
// 몸 반지름(0.25)보다 조금 좁게: 벽에 붙어 선 캐릭터의 어깨가 벽 상자에 닿지 않게
const HALF_BODY = 0.2;
/** 시선 위로 거리에 비례해 넓혀 보는 정도(카메라 바로 위에 걸린 것이 화면 위쪽을 덮지 않게) */
export const UPWARD_CONE = 0.12;

export interface SightLines {
  /** 카메라에서 캐릭터(feet = 발밑)의 머리·정강이·양어깨로 가는 시선을 잡는다 */
  aim(eye: Point, feet: Point): void;
  /** 시선 하나라도 상자에 걸리는가 */
  blockedBy(shape: readonly Box3[]): boolean;
}

export function createSightLines(): SightLines {
  const lines = Array.from({ length: 5 }, () => ({ ray: new Ray(), length: 0 }));
  const hit = new Vector3();
  let used = 0;

  const add = (eye: Point, lift: number, x: number, y: number, z: number) => {
    const line = lines[used++];
    if (!line) return;
    const { origin, direction } = line.ray;
    origin.set(eye.x, eye.y + lift, eye.z);
    direction.set(x, y, z).sub(origin);
    line.length = direction.length();
    direction.normalize();
  };

  return {
    aim(eye, feet) {
      const dx = feet.x - eye.x;
      const dz = feet.z - eye.z;
      const flat = Math.hypot(dx, dz);
      const sx = flat > 1e-6 ? (dz / flat) * HALF_BODY : 0;
      const sz = flat > 1e-6 ? (-dx / flat) * HALF_BODY : 0;
      used = 0;
      add(eye, 0, feet.x, feet.y + HEAD_Y, feet.z);
      add(eye, 0, feet.x, feet.y + SHIN_Y, feet.z);
      add(eye, 0, feet.x + sx, feet.y + CHEST_Y, feet.z + sz);
      add(eye, 0, feet.x - sx, feet.y + CHEST_Y, feet.z - sz);
      add(eye, flat * UPWARD_CONE, feet.x, feet.y + HEAD_Y, feet.z);
    },
    blockedBy(shape) {
      for (const b of shape) {
        for (const { ray, length } of lines) {
          // 카메라가 소품 안에 들어간 경우. intersectBox는 이때 빠져나가는 점을 준다
          if (b.containsPoint(ray.origin)) return true;
          if (ray.intersectBox(b, hit) && hit.distanceTo(ray.origin) <= length) return true;
        }
      }
      return false;
    },
  };
}
