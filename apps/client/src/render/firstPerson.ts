import { Euler, MathUtils, Quaternion, Vector3, type PerspectiveCamera } from 'three';

/** 발밑에서 눈까지(m) */
const EYE_M = 1.55;
/** 세로 화각(도). 폰 가로 화면에서 옆으로 약 108도까지 보인다 */
const FOV = 65;
// 바로 앞의 벽·눈사람 속이 비치지 않게 3인칭보다 가까이서부터 그린다
const NEAR = 0.05;
export const MAX_LOOK_PITCH = (75 * Math.PI) / 180;
const START_PITCH = 0.06;
const SWITCH_MS = 250;
// 카메라가 이보다 눈에 가까우면 내 몸 안쪽이 보인다
const INSIDE_M = 0.9;

export interface FirstPerson {
  /** 1인칭으로 옮겨 가는 중이거나 1인칭이거나 돌아오는 중이다(카메라가 3인칭 자리에 없다) */
  readonly active: boolean;
  /** 다 옮겨 가 눈으로 보고 있다 */
  readonly settled: boolean;
  /** 카메라가 몸에 너무 가까워 내 몸을 그리면 안 된다 */
  readonly inside: boolean;
  readonly eye: Vector3;
  /** 눈으로 보는 방향(길이 1) */
  readonly dir: Vector3;
  /** 3인칭 카메라를 놓은 뒤 매 프레임. feet = 발밑(뛰면 뜬 높이까지), yaw·dPitch는 followCamera와 같은 부호 */
  update(
    dtMs: number,
    wanted: boolean,
    feet: { x: number; y: number; z: number },
    yaw: number,
    dPitch: number,
  ): void;
}

/** 3인칭 카메라 위에 덧입히는 눈높이 카메라. 몸을 돌리는 방향(yaw)은 3인칭과 나눠 써 오가도 보던 쪽이 그대로다 */
export function createFirstPerson(camera: PerspectiveCamera): FirstPerson {
  const calm = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const third = { fov: camera.fov, near: camera.near };
  const eye = new Vector3();
  const dir = new Vector3(0, 0, -1);
  const turn = new Euler(0, 0, 0, 'YXZ');
  const gaze = new Quaternion();
  let pitch = START_PITCH;
  let t = 0;

  const lens = (fov: number, near: number) => {
    if (camera.fov === fov && camera.near === near) return;
    camera.fov = fov;
    camera.near = near;
    camera.updateProjectionMatrix();
  };

  return {
    get active() {
      return t > 0;
    },
    get settled() {
      return t === 1;
    },
    get inside() {
      return t > 0 && camera.position.distanceTo(eye) < INSIDE_M;
    },
    eye,
    dir,
    update(dtMs, wanted, feet, yaw, dPitch) {
      const was = t;
      const step = calm ? 1 : dtMs / SWITCH_MS;
      t = MathUtils.clamp(t + (wanted ? step : -step), 0, 1);
      if (t === 0) {
        if (was > 0) lens(third.fov, third.near);
        return;
      }
      pitch = MathUtils.clamp(pitch + dPitch, -MAX_LOOK_PITCH, MAX_LOOK_PITCH);
      eye.set(feet.x, feet.y + EYE_M, feet.z);
      gaze.setFromEuler(turn.set(-pitch, yaw, 0));
      dir.set(0, 0, -1).applyQuaternion(gaze);
      const k = MathUtils.smoothstep(t, 0, 1);
      camera.position.lerp(eye, k);
      camera.quaternion.slerp(gaze, k);
      lens(MathUtils.lerp(third.fov, FOV, k), NEAR);
    },
  };
}
