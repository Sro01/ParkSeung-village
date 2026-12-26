import { surfaceAt, type MapDef, type Vec2 } from '@psv/shared';

// 시간 상수(초). 클수록 미끄럽다
/** 조이스틱을 밀 때 그 방향의 최고 속도에 다가가는 시간. 빙판의 출발과 방향 틀기 */
const PUSH_TAU = 0.45;
/** 손을 놓고 미끄러지는 시간. 최고 속도로 달리다 놓으면 약 (최고 속도 × 이 값)m를 간다 */
const COAST_TAU = 0.35;
/** 빙판을 벗어나 보통 걸음으로 돌아오는 시간 */
const LEAVE_TAU = 0.1;
/** 손을 놓은 채 이보다 느려지면 선다(m/s) */
const STOP_SPEED = 0.15;
/** 빙판 밖에서 걸음과의 차이가 이보다 작으면 미끄러짐이 끝난다(m/s) */
const GRIP_SPEED = 0.3;

export const onIce = (map: Pick<MapDef, 'surfaces'>, at: Vec2): boolean =>
  surfaceAt(map, at) === 'ice';

/** 주민이 지금 움직이는 속도(m/s) */
export interface Glide {
  vx: number;
  vz: number;
  /** 빙판에서 얻은 속도가 남아 있다 */
  sliding: boolean;
}

export const createGlide = (): Glide => ({ vx: 0, vz: 0, sliding: false });

export function stopGlide(glide: Glide): void {
  glide.vx = 0;
  glide.vz = 0;
  glide.sliding = false;
}

/**
 * dtMs 동안 옮길 거리를 out에 쓰고 속도를 고친다. dir은 월드 방향(길이 1을 넘으면 1로 자름), maxSpeed는 m/s.
 * 속도가 지수로 다가가는 식을 그대로 적분해 프레임 시간이 달라도 같은 자리에 닿는다
 */
export function stepGlide(
  glide: Glide,
  dir: Vec2,
  maxSpeed: number,
  ice: boolean,
  dtMs: number,
  out: Vec2,
): Vec2 {
  const len = Math.hypot(dir.x, dir.z);
  const push = Math.min(1, len);
  const k = len > 1e-6 ? (push / len) * maxSpeed : 0;
  const wantX = dir.x * k;
  const wantZ = dir.z * k;
  const dt = Math.max(0, dtMs) / 1000;
  if (ice) glide.sliding = true;
  if (!glide.sliding) {
    glide.vx = wantX;
    glide.vz = wantZ;
    out.x = wantX * dt;
    out.z = wantZ * dt;
    return out;
  }
  const tau = ice ? COAST_TAU + (PUSH_TAU - COAST_TAU) * push : LEAVE_TAU;
  const left = Math.exp(-dt / tau);
  const slipX = glide.vx - wantX;
  const slipZ = glide.vz - wantZ;
  out.x = wantX * dt + slipX * tau * (1 - left);
  out.z = wantZ * dt + slipZ * tau * (1 - left);
  glide.vx = wantX + slipX * left;
  glide.vz = wantZ + slipZ * left;
  const slip = Math.hypot(glide.vx - wantX, glide.vz - wantZ);
  if (!ice && slip < GRIP_SPEED) glide.sliding = false;
  if (k === 0 && slip < STOP_SPEED) {
    glide.vx = 0;
    glide.vz = 0;
  }
  return out;
}

/** 가려던 거리(step)보다 덜 갔으면 막은 면으로 파고드는 속도만 없앤다. 벽을 따라가는 속도는 남는다 */
export function bumpGlide(glide: Glide, step: Vec2, movedX: number, movedZ: number): void {
  const bx = movedX - step.x;
  const bz = movedZ - step.z;
  const b = Math.hypot(bx, bz);
  if (b < 1e-6) return;
  const into = (glide.vx * bx + glide.vz * bz) / b;
  if (into >= 0) return;
  glide.vx -= (bx / b) * into;
  glide.vz -= (bz / b) * into;
}
