import type { PerspectiveCamera } from 'three';
import type { Vec2 } from '@psv/shared';

const MIN_PITCH = 0.12;
const MAX_PITCH = 1.25;
// 이 시간(ms)마다 남은 거리의 약 63%를 따라잡는다
const FOLLOW_TAU_MS = 120;

export interface FollowTarget {
  x: number;
  y: number;
  z: number;
}

export interface FollowCamera {
  /** 카메라가 대상의 어느 쪽에 있는지(라디안). 0이면 +Z 쪽에서 -Z를 본다. */
  yaw: number;
  /** 내려다보는 각(라디안), MIN~MAX로 제한된다. */
  pitch: number;
  distance: number;
  /** 매 프레임: cameraDelta를 더하고 대상을 부드럽게 따라간다. */
  update(target: FollowTarget, dtMs: number, delta?: { yaw: number; pitch: number }): void;
  /** 보간 없이 대상 위치로 바로 옮긴다(씬 진입·순간이동). */
  snap(target: FollowTarget): void;
}

export function clampPitch(pitch: number): number {
  return Math.min(MAX_PITCH, Math.max(MIN_PITCH, pitch));
}

/** 입력의 move(x 오른쪽, z 아래=뒤)를 카메라 yaw 기준 월드 방향(Vec2)으로 돌린다. 길이는 유지된다. */
export function cameraRelativeMove(move: Vec2, yaw: number): Vec2 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { x: move.x * c + move.z * s, z: -move.x * s + move.z * c };
}

export function createFollowCamera(
  camera: PerspectiveCamera,
  opts: { distance?: number; height?: number; yaw?: number; pitch?: number } = {},
): FollowCamera {
  // 카메라가 바라보는 점은 발밑이 아니라 머리 높이쯤이다
  const height = opts.height ?? 1.2;
  const focus = { x: 0, y: 0, z: 0 };

  const place = (rig: FollowCamera) => {
    const flat = Math.cos(rig.pitch) * rig.distance;
    camera.position.set(
      focus.x + Math.sin(rig.yaw) * flat,
      focus.y + height + Math.sin(rig.pitch) * rig.distance,
      focus.z + Math.cos(rig.yaw) * flat,
    );
    camera.lookAt(focus.x, focus.y + height, focus.z);
  };

  const rig: FollowCamera = {
    yaw: opts.yaw ?? 0,
    pitch: clampPitch(opts.pitch ?? 0.45),
    distance: opts.distance ?? 6,
    update(target, dtMs, delta) {
      if (delta) {
        rig.yaw += delta.yaw;
        rig.pitch = clampPitch(rig.pitch + delta.pitch);
      }
      const k = 1 - Math.exp(-dtMs / FOLLOW_TAU_MS);
      focus.x += (target.x - focus.x) * k;
      focus.y += (target.y - focus.y) * k;
      focus.z += (target.z - focus.z) * k;
      place(rig);
    },
    snap(target) {
      focus.x = target.x;
      focus.y = target.y;
      focus.z = target.z;
      place(rig);
    },
  };
  return rig;
}
