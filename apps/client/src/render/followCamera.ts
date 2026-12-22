import type { PerspectiveCamera } from 'three';
import type { Vec2 } from '@psv/shared';

const MIN_PITCH = 0.12;
const MAX_PITCH = 1.25;
// 이 시간(ms)마다 남은 거리의 약 63%를 따라잡는다
const FOLLOW_TAU_MS = 120;

/** 줌 거리 범위와 가까울 때 바라보는 높이. 개발 모드 조정 창(F9)이 실행 중에 바꾼다 */
export const CAMERA_TUNING = {
  /** 핀치·휠로 바꿀 수 있는 카메라 거리 범위(m) */
  zoomMin: 1.5,
  zoomMax: 10,
  /** 이 거리보다 가까이 당기면 바라보는 높이를 낮춰 zoomMin에서 nearLookHeight가 된다 */
  nearZoomFrom: 4,
  nearLookHeight: 0.5,
};
// 줌 값은 바뀔 때마다가 아니라 이 간격(ms)에 한 번만 저장한다
const ZOOM_SAVE_INTERVAL_MS = 500;
// 저장값이 숫자가 아닐 때 쓰는 거리(prefs 기본값과 같다)
const FALLBACK_ZOOM = 6.5;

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
  /** 바라보는 점의 높이(대상 발밑 기준, m) */
  height: number;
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
  const focus = { x: 0, y: 0, z: 0 };

  const place = (rig: FollowCamera) => {
    const flat = Math.cos(rig.pitch) * rig.distance;
    camera.position.set(
      focus.x + Math.sin(rig.yaw) * flat,
      focus.y + rig.height + Math.sin(rig.pitch) * rig.distance,
      focus.z + Math.cos(rig.yaw) * flat,
    );
    camera.lookAt(focus.x, focus.y + rig.height, focus.z);
  };

  const rig: FollowCamera = {
    yaw: opts.yaw ?? 0,
    pitch: clampPitch(opts.pitch ?? 0.45),
    distance: opts.distance ?? 6,
    // 카메라가 바라보는 점은 발밑이 아니라 머리 높이쯤이다
    height: opts.height ?? 1.2,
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

export function clampZoom(distance: number): number {
  return Math.min(CAMERA_TUNING.zoomMax, Math.max(CAMERA_TUNING.zoomMin, distance));
}

/** 줌 거리에 맞는 바라보는 높이: 가까이 당기면 낮춰서 씅질이·내 캐릭터가 화면 가운데 오게 한다 */
export function zoomLookHeight(distance: number, base: number): number {
  const { nearZoomFrom, zoomMin, nearLookHeight } = CAMERA_TUNING;
  if (distance >= nearZoomFrom || nearZoomFrom <= zoomMin) return base;
  const t = (nearZoomFrom - clampZoom(distance)) / (nearZoomFrom - zoomMin);
  return base + (nearLookHeight - base) * t;
}

export interface CameraZoom {
  /** 사용자가 고른 거리(범위 안). 가림 보정 전 값 */
  readonly distance: number;
  /** distance에 맞는 바라보는 높이 */
  readonly height: number;
  /** 매 프레임: 입력의 zoom 배율을 곱하고, 바뀐 값은 묶어서 저장한다 */
  update(factor: number, dtMs: number): void;
  /** 아직 저장하지 않은 값을 바로 저장한다(화면을 떠날 때) */
  flush(): void;
}

/** 저장된 줌 거리를 쓰는 카메라 줌. 다른 화면이 저장값을 바꾸면 다음 프레임에 따른다(load는 매 프레임 불린다). */
export function createCameraZoom(
  store: { load(): number; save(distance: number): void },
  baseHeight: number,
): CameraZoom {
  let seen = store.load();
  let distance = Number.isFinite(seen) ? clampZoom(seen) : FALLBACK_ZOOM;
  let dirty = false;
  let sinceSave = Infinity;

  const flush = () => {
    if (!dirty) return;
    dirty = false;
    sinceSave = 0;
    seen = distance;
    store.save(distance);
  };

  return {
    get distance() {
      return distance;
    },
    get height() {
      return zoomLookHeight(distance, baseHeight);
    },
    update(factor, dtMs) {
      const stored = store.load();
      if (stored !== seen && !dirty) {
        seen = stored;
        if (Number.isFinite(stored)) distance = clampZoom(stored);
      }
      sinceSave += dtMs;
      if (factor !== 1 && Number.isFinite(factor)) {
        const next = clampZoom(distance * factor);
        if (next !== distance) {
          distance = next;
          dirty = true;
        }
      }
      if (dirty && sinceSave >= ZOOM_SAVE_INTERVAL_MS) flush();
    },
    flush,
  };
}
