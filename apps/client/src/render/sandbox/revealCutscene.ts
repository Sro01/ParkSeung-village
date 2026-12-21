import { Vector3, type Fog, type Object3D, type PerspectiveCamera } from 'three';

/**
 * "사실 마을도 아님." 반전 연출(박승마을). 카메라가 내 캐릭터에서 위·뒤로 빠져 마을을 내려다보는 동안
 * 마을 뒤(북쪽, 맵 밖)에 고층 아파트 101동이 땅에서 솟아 드러난다. 시간 → 카메라·자막 단계는 순수 함수다.
 */

export const REVEAL_DURATION_MS = 10_600;
export const REVEAL_SKIP_AFTER_MS = 3000;

export type RevealPhase = 'intro' | 'hint' | 'title' | 'subtitle' | 'outro' | 'done';

// 단계 경계(ms): 빠지기 시작 → "사실…" → "사실 마을도 아님." → 작은 글씨 → 돌아오기
const HINT_AT = 1800;
const TITLE_AT = 4200;
const SUBTITLE_AT = 5800;
const OUTRO_AT = 8800;

const PULL_FROM = 600;
const PULL_TO = 4800;
const RETURN_FROM = 8600;
const RETURN_TO = 10_200;
const RISE_FROM = 1200;
const RISE_TO = 4200;
// 넓은 자리에서 머무는 동안 아주 조금 다가간다(정지 화면처럼 보이지 않게)
const DRIFT_M = 2.5;

/** 박승마을 연출 무대: 아파트 자리·크기, 카메라가 빠져 머무는 넓은 자리 */
export const REVEAL_STAGE = {
  apt: { x: 50, z: -42, scale: 2.4, rotY: 0 },
  // 마을 전체(앞마당)와 아파트 옥상 "101" 표지가 함께 들도록: 남쪽 멀리 높이 42m에서 거의 수평으로, 화각을 넓혀서
  camera: new Vector3(50, 42, 135),
  look: new Vector3(50, 44, -30),
  fov: 64,
};

export function revealPhase(tMs: number): RevealPhase {
  if (tMs >= REVEAL_DURATION_MS) return 'done';
  if (tMs >= OUTRO_AT) return 'outro';
  if (tMs >= SUBTITLE_AT) return 'subtitle';
  if (tMs >= TITLE_AT) return 'title';
  if (tMs >= HINT_AT) return 'hint';
  return 'intro';
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const easeOut = (x: number) => 1 - (1 - x) ** 3;

/** 아파트가 땅에서 솟은 정도 0~1 */
export function aptRise(tMs: number): number {
  return easeOut(clamp01((tMs - RISE_FROM) / (RISE_TO - RISE_FROM)));
}

const dir = new Vector3();

/**
 * 시간 → 카메라 위치·바라보는 점(out에 쓴다). from = 연출 직전 내 추적 카메라.
 * 빠질 때는 높이가 먼저 오르고(ease-out) 수평은 천천히(ease-in-out), 돌아올 때는 그 반대로
 */
export function revealCameraPose(
  tMs: number,
  from: { pos: Vector3; look: Vector3 },
  outPos: Vector3,
  outLook: Vector3,
): void {
  const wide = REVEAL_STAGE;
  if (tMs <= PULL_FROM || tMs >= RETURN_TO) {
    outPos.copy(from.pos);
    outLook.copy(from.look);
    return;
  }
  if (tMs < PULL_TO) {
    const k = clamp01((tMs - PULL_FROM) / (PULL_TO - PULL_FROM));
    const h = easeInOut(k);
    outPos.lerpVectors(from.pos, wide.camera, h);
    outPos.y = from.pos.y + (wide.camera.y - from.pos.y) * easeOut(k);
    outLook.lerpVectors(from.look, wide.look, h);
    return;
  }
  // 넓은 자리: 아파트 쪽으로 조금씩 다가간다
  const drift = clamp01((tMs - PULL_TO) / (RETURN_FROM - PULL_TO)) * DRIFT_M;
  dir.subVectors(wide.look, wide.camera).normalize();
  const atWide = outPos.copy(wide.camera).addScaledVector(dir, drift);
  if (tMs < RETURN_FROM) {
    outLook.copy(wide.look);
    return;
  }
  const k = easeInOut(clamp01((tMs - RETURN_FROM) / (RETURN_TO - RETURN_FROM)));
  outPos.lerpVectors(atWide, from.pos, k);
  outLook.lerpVectors(wide.look, from.look, k);
}

/** 시간 → 세로 화각: 빠지는 동안 넓어졌다가 돌아올 때 원래대로 */
export function revealFov(tMs: number, fromFov: number): number {
  const wide = REVEAL_STAGE.fov;
  if (tMs <= PULL_FROM || tMs >= RETURN_TO) return fromFov;
  if (tMs < PULL_TO)
    return fromFov + (wide - fromFov) * easeInOut((tMs - PULL_FROM) / (PULL_TO - PULL_FROM));
  if (tMs < RETURN_FROM) return wide;
  return wide + (fromFov - wide) * easeInOut((tMs - RETURN_FROM) / (RETURN_TO - RETURN_FROM));
}

export interface RevealCutscene {
  readonly elapsed: number;
  /** 매 프레임. 끝났으면 true */
  update(dtMs: number): boolean;
  /** 건너뛰기(3초 뒤부터). 곧바로 끝난다 */
  skip(): boolean;
  /** 아파트를 떼고 안개·화각을 되돌린다(아파트 자원 해제는 만든 쪽이) */
  finish(): void;
}

// 아파트가 안개에 묻히지 않게 연출 동안 안개를 멀리 민다
const REVEAL_FOG_FAR = 420;

export function createRevealCutscene(opts: {
  camera: PerspectiveCamera;
  apt: Object3D;
  /** 아파트 키(배율 적용 전, m). 땅 아래에서 이만큼 솟는다 */
  aptHeight: number;
  fog: Fog | null;
  from: { pos: Vector3; look: Vector3 };
  onPhase(phase: RevealPhase, canSkip: boolean): void;
}): RevealCutscene {
  const { camera, apt, fog, from } = opts;
  const stage = REVEAL_STAGE.apt;
  apt.position.set(stage.x, -opts.aptHeight * stage.scale, stage.z);
  apt.rotation.y = stage.rotY;
  apt.scale.setScalar(stage.scale);
  const fogFar = fog?.far ?? 0;
  if (fog) fog.far = REVEAL_FOG_FAR;
  const fromFov = camera.fov;
  const pos = new Vector3();
  const look = new Vector3();
  let t = 0;
  let phase: RevealPhase | null = null;
  let canSkip = false;
  let finished = false;

  const report = () => {
    const p = revealPhase(t);
    const s = t >= REVEAL_SKIP_AFTER_MS && p !== 'done';
    if (p !== phase || s !== canSkip) {
      phase = p;
      canSkip = s;
      opts.onPhase(p, s);
    }
  };

  const finish = () => {
    if (finished) return;
    finished = true;
    apt.removeFromParent();
    if (fog) fog.far = fogFar;
    camera.fov = fromFov;
    camera.updateProjectionMatrix();
  };

  report();
  return {
    get elapsed() {
      return t;
    },
    update(dtMs) {
      if (finished) return true;
      t = Math.min(REVEAL_DURATION_MS, t + dtMs);
      apt.position.y = -(1 - aptRise(t)) * opts.aptHeight * stage.scale;
      revealCameraPose(t, from, pos, look);
      camera.position.copy(pos);
      camera.lookAt(look);
      const fov = revealFov(t, fromFov);
      if (fov !== camera.fov) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      report();
      return phase === 'done';
    },
    skip() {
      if (finished || t < REVEAL_SKIP_AFTER_MS) return false;
      t = REVEAL_DURATION_MS;
      report();
      return true;
    },
    finish,
  };
}
