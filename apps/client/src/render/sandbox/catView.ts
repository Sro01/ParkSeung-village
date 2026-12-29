import {
  AnimationClip,
  AnimationMixer,
  Group,
  LoopOnce,
  LoopRepeat,
  Mesh,
  MeshStandardMaterial,
  Vector3,
  type AnimationAction,
  type Object3D,
} from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { CAT_TUNING, type GuestSpot } from '@psv/game-core';
import type { CatStateName, Vec2 } from '@psv/shared';
import { loadGltf } from '../assets';
import { disposeObject } from '../dispose';
import { createBlobShadow } from '../engine';
import { loadCostume, type CatCostume } from './catCostume';
import { createGuestMotion, type CatPose } from './guestMotion';

export const CAT_URL = '/models/seungjil.glb';

/** 씅질이 glb의 클립 27개 */
export const CAT_CLIPS = [
  'idle',
  'walk',
  'run',
  'sit',
  'loaf',
  'groom',
  'nap',
  'meow',
  'eat',
  'patReact',
  'petReact',
  'purr',
  'rub',
  'followWalk',
  'held',
  'lapSit',
  'hiss',
  'bite',
  'wailFollow',
  'hide',
  'lickNose',
  'bellyUp',
  'scratch',
  'peek',
  'lie',
  'curl',
  'punch',
] as const;
export type CatClip = (typeof CAT_CLIPS)[number];

/** 서버 CatState.state → 기본 클립. 움직임에 따른 바꿈은 catClipFor */
export const CAT_STATE_CLIPS: Readonly<Record<CatStateName, { clip: CatClip; loop: boolean }>> = {
  idle: { clip: 'idle', loop: true },
  wander: { clip: 'walk', loop: true },
  goHome: { clip: 'walk', loop: true },
  approach: { clip: 'walk', loop: true },
  nap: { clip: 'nap', loop: true },
  groom: { clip: 'groom', loop: true },
  loaf: { clip: 'loaf', loop: true },
  demand: { clip: 'meow', loop: true },
  eat: { clip: 'eat', loop: true },
  reactPat: { clip: 'patReact', loop: false },
  reactPet: { clip: 'petReact', loop: false },
  purr: { clip: 'purr', loop: true },
  rub: { clip: 'rub', loop: false },
  chase: { clip: 'wailFollow', loop: true },
  follow: { clip: 'followWalk', loop: true },
  held: { clip: 'held', loop: true },
  lapSit: { clip: 'lapSit', loop: true },
  hiss: { clip: 'hiss', loop: false },
  bite: { clip: 'bite', loop: false },
  lickNose: { clip: 'lickNose', loop: false },
  bellyUp: { clip: 'bellyUp', loop: true },
  // 엎드려 고개를 들어야 누운 주민의 얼굴을 마주 본다
  bellyNap: { clip: 'lie', loop: true },
  scratch: { clip: 'scratch', loop: true },
};

/** 게임 안 씅질이 배율. 원본(등 높이 0.45m)은 주민(1.8m) 옆에서 너무 작아 화면에서 찾기 어렵다 */
export const CAT_VIEW_SCALE = 1.5;
/** 주민 품·무릎에 붙어 있을 때 배율(주민을 다 가리지 않게 조금 낮춘다) */
export const CAT_HELD_SCALE = 1.1;

// 몸의 끝과 가운데에 있는 뼈. tip = 뼈에서 귀 끝까지(m)
const BODY_BONES: readonly { name: string; tip?: number }[] = [
  { name: 'EarL', tip: 0.1 },
  { name: 'EarR', tip: 0.1 },
  { name: 'Head' },
  { name: 'Jaw' },
  { name: 'Chest' },
  { name: 'Hips' },
  { name: 'FrontPawL' },
  { name: 'FrontPawR' },
  { name: 'HindFootL' },
  { name: 'HindFootR' },
  { name: 'Tail3' },
  { name: 'Tail5' },
];

const MOVING_SPEED = 0.15;
// 걷기 속도와 우다다 속도의 한가운데부터 run. 화면의 속도 추정은 수신 간격 때문에 ±30%쯤 흔들려서 기준이 실제 속도에 붙어 있으면 클립이 계속 바뀐다
const RUN_FROM = (CAT_TUNING.walkSpeed + CAT_TUNING.runSpeed) / 2;
// 추격은 우다다일 때만 run, 그 아래(추격 기본 속도)는 울며 따라오기
const CHASE_RUN_FROM = (CAT_TUNING.chaseSpeed + CAT_TUNING.runSpeed) / 2;
// 주민을 따라올 때는 기본 속도에서 이미 run(followWalk는 이 속도에서 발이 미끄러진다)
const FOLLOW_RUN_FROM = CAT_TUNING.followSpeed * 0.7;
// 한 번 바뀐 걸음은 기준의 이 비율을 넘게 벗어나야 되돌아간다(기준 근처에서 왔다 갔다 하지 않게)
const GAIT_HOLD = 0.2;
const MOVING_CLIPS: ReadonlySet<CatClip> = new Set(['walk', 'followWalk', 'wailFollow', 'run']);
// 자연 속도는 배율 1.0 기준(걷기 0.52, 달리기 2.5m/s). 키운 만큼 보폭도 커진다
const GAIT: Readonly<
  Record<'walk' | 'followWalk' | 'wailFollow' | 'run', { natural: number; max: number }>
> = {
  walk: { natural: 0.52 * CAT_VIEW_SCALE, max: 2.4 },
  followWalk: { natural: 0.52 * CAT_VIEW_SCALE, max: 2.4 },
  wailFollow: { natural: 0.52 * CAT_VIEW_SCALE, max: 4.5 },
  run: { natural: 2.5 * CAT_VIEW_SCALE, max: 1.9 },
};
const MIN_TIME_SCALE = 0.6;
const FLOOR_CLIPS: ReadonlySet<CatClip> = new Set([
  'sit',
  'loaf',
  'nap',
  'hide',
  'lapSit',
  'lickNose',
  'bellyUp',
  'scratch',
  'peek',
  'lie',
  'curl',
]);
/** 한 번 재생 클립이 끝난 뒤 이어 둘 자세(기본 idle). 코 핥기는 앉은 자세로 끝난다 */
const AFTER_ONCE: Partial<Record<CatClip, CatClip>> = { lickNose: 'sit' };

/** 그 빠르기(m/s)에 발이 미끄러지지 않는 걸음 */
export const gait = (clip: keyof typeof GAIT, speed: number) => ({
  clip,
  loop: true,
  timeScale: Math.min(GAIT[clip].max, Math.max(MIN_TIME_SCALE, speed / GAIT[clip].natural)),
});

/**
 * 상태와 실제 이동 속도(m/s) → 재생할 클립·반복 여부·재생 속도(발 미끄러짐을 줄이게 자연 속도에 맞춤).
 * prev는 지금 재생 중인 클립: 걷기↔달리기, 멈춤↔걷기 기준에 여유를 둬서 속도가 기준 근처에서 흔들려도 클립이 버틴다.
 */
export function catClipFor(
  state: CatStateName,
  speed: number,
  prev?: CatClip,
): { clip: CatClip; loop: boolean; timeScale: number } {
  const hold = (from: number, on: boolean) =>
    on ? from * (1 - GAIT_HOLD) : from * (1 + GAIT_HOLD);
  const moving = speed >= hold(MOVING_SPEED, prev !== undefined && MOVING_CLIPS.has(prev));
  const runs = (from: number) => speed >= hold(from, prev === 'run');
  switch (state) {
    case 'wander':
    case 'goHome':
    case 'approach':
      return runs(RUN_FROM) ? gait('run', speed) : gait('walk', speed);
    case 'chase':
      if (runs(CHASE_RUN_FROM)) return gait('run', speed);
      return moving ? gait('wailFollow', speed) : { clip: 'meow', loop: true, timeScale: 1 };
    case 'follow':
      if (!moving) return { clip: 'idle', loop: true, timeScale: 1 };
      return runs(FOLLOW_RUN_FROM) ? gait('run', speed) : gait('followWalk', speed);
    case 'demand':
      if (moving) return runs(RUN_FROM) ? gait('run', speed) : gait('walk', speed);
      return { clip: 'meow', loop: true, timeScale: 1 };
    default:
      return { ...CAT_STATE_CLIPS[state], timeScale: 1 };
  }
}

/** a에서 b로 짧은 쪽으로 k(0~1)만큼 돈 각도 */
export function smoothAngle(a: number, b: number, k: number): number {
  const diff = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + diff * k;
}

const HEAD_BONES: ReadonlySet<string> = new Set([
  'Neck',
  'Head',
  'Jaw',
  'LidL',
  'LidR',
  'EarL',
  'EarR',
  'Tongue',
  'TongueTip',
]);

/** 클립을 몸(다리·몸통·꼬리)과 머리(목 위)로 나눈다. 둘을 다른 속도로 동시에 재생할 수 있다 */
export function splitHead(clip: AnimationClip): { body: AnimationClip; head: AnimationClip } {
  const onHead = (track: string) => HEAD_BONES.has(track.slice(0, track.lastIndexOf('.')));
  const part = (name: string, head: boolean) =>
    new AnimationClip(
      `${clip.name}${name}`,
      clip.duration,
      clip.tracks.filter((t) => onHead(t.name) === head),
    );
  return { body: part('Body', false), head: part('Head', true) };
}

export interface CatView {
  /** 씬에 넣는 그룹(몸·그림자). 그룹 자체는 원점에 두고 setPose로 움직인다 */
  readonly root: Group;
  readonly state: CatStateName;
  /** 지금 재생 중인 클립(e2e·조정 확인용) */
  readonly clip: CatClip;
  /** speed를 주면 그 값으로, 없으면 setPose 변화로 추정한 속도로 걷기·달리기를 고른다 */
  setState(state: CatStateName, opts?: { speed?: number }): void;
  /** 서버 위치·방향(틱마다). 프레임 사이는 부드럽게 따라간다. 5m 넘게 뛰면 바로 옮긴다 */
  setPose(pos: Vec2, y: number, facing: number): void;
  /** 다음 setPose에서 부드럽게 따라가지 않고 그 자리에서 시작한다(다시 초대했을 때) */
  resetPose(): void;
  /** held·lapSit·bellyNap 때 주민의 받침 노드(ResidentView.anchor)에 붙인다. null이면 떼어 제자리로 */
  attachTo(anchor: Object3D | null): void;
  /**
   * 가구에 자리를 잡았으면 그 자리, 떠나면 null. 바뀔 때만 부른다.
   * 자리가 있는 동안에는 setPose 대신 spot.place·ry에 그리고, 놓을 곳·동작의 세부는 이 뷰가 정한다
   */
  setGuestSpot(spot: GuestSpot | null): void;
  /** 지금 그려진 자세의 몸 곳곳(월드 좌표, 귀 끝부터 발·꼬리 끝까지). 다음에 부르면 덮어쓴다 */
  bodyPoints(): readonly Vector3[];
  /** 상태가 바뀔 때(소리는 조립 쪽이 이 콜백에서 낸다). 반환값은 해제 */
  onStateChange(cb: (next: CatStateName, prev: CatStateName) => void): () => void;
  update(dtMs: number): void;
  dispose(): void;
}

const POSE_TAU_MS = 100;
const FACING_TAU_MS = 90;
const SPEED_TAU_MS = 200;
const SNAP_DIST = 5;
const STILL_AFTER_MS = 350;

/**
 * 검정 단모로 읽히게 하는 털. 비스듬한 면이 하얗게 번들거리는 반사와 테두리 조명을 빼고(PSV_FUR),
 * 배경과 겨우 구분될 만큼 가는 푸른 윤곽만 더한다. 색은 그 장면의 Mood.fur. 추가 드로우콜 없음
 */
function addRim(material: MeshStandardMaterial): void {
  material.defines = { ...material.defines, PSV_FUR: '' };
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
      float furRim = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 5.0);
      totalEmissiveRadiance += psvFur * furRim + psvFur.b * vec3(0.03, 0.029, 0.034) * (normal.y * 0.5 + 0.5);`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
      reflectedLight.directSpecular *= 0.22;`,
      );
  };
  material.customProgramCacheKey = () => 'psvCatRim';
}

/** 밤에도 눈의 초록이 푸른 달빛에 묻히지 않게 제 색으로 조금 빛난다(까만 눈동자는 그대로) */
function lightEyes(material: MeshStandardMaterial): void {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      totalEmissiveRadiance += vColor.rgb * vec3(0.3, 0.55, 0.22);`,
    );
  };
  material.customProgramCacheKey = () => 'psvCatEyes';
}

/** 씅질이 복제본의 털과 눈에 우리 셰이더를 단다. 재질은 복제하므로 캐시된 glb 원본은 그대로다 */
export function paintCat(body: Object3D): void {
  body.traverse((o) => {
    if (!(o instanceof Mesh) || !(o.material instanceof MeshStandardMaterial)) return;
    const light =
      o.material.name === 'SeungjilFur'
        ? addRim
        : o.material.name === 'SeungjilEye'
          ? lightEyes
          : null;
    if (!light) return;
    o.material = o.material.clone();
    light(o.material);
  });
}

export async function createCatView(opts: { costume?: CatCostume } = {}): Promise<CatView> {
  const [gltf, costume] = await Promise.all([
    loadGltf(CAT_URL),
    opts.costume ? loadCostume(opts.costume) : null,
  ]);
  const clips = new Map<string, AnimationClip>(gltf.animations.map((c) => [c.name, c]));

  const root = new Group();
  root.name = 'CatView';
  const body = cloneSkinned(gltf.scene);
  body.name = 'Seungjil';
  paintCat(body);
  costume?.wear(body);
  body.scale.setScalar(CAT_VIEW_SCALE);
  // 몸통 폭 0.36m·길이 0.82m(배율 1.0)를 덮는 정도
  const blob = createBlobShadow(0.3 * CAT_VIEW_SCALE);
  root.add(body, blob);

  // 추격은 걸음을 4배 넘게 빨리 돌린다. 우는 고갯짓까지 빨라지면 머리가 떨려 보여서 머리는 제 속도로 따로 돌린다
  const wail = clips.get('wailFollow');
  const wailParts = wail && splitHead(wail);
  if (wailParts) clips.set('wailFollow', wailParts.body);

  const bodyPoints = BODY_BONES.flatMap(({ name, tip = 0 }) => {
    const bone = body.getObjectByName(name);
    return bone ? [{ bone, tip, at: new Vector3() }] : [];
  });
  const bodyAt = bodyPoints.map((p) => p.at);

  const mixer = new AnimationMixer(body);
  const wailHead = wailParts && mixer.clipAction(wailParts.head);
  const actions = new Map<string, AnimationAction>();
  const actionOf = (clip: CatClip) => {
    let a = actions.get(clip);
    const c = clips.get(clip);
    if (!a && c) {
      a = mixer.clipAction(c);
      actions.set(clip, a);
    }
    return a;
  };

  let state: CatStateName = 'idle';
  let forcedSpeed: number | undefined;
  let current: { clip: CatClip; action: AnimationAction; loop: boolean } | null = null;
  /** 한 번 재생 클립이 끝났으면 상태가 바뀔 때까지 이어 둘 클립 */
  let afterOnce: CatClip | null = null;
  const listeners = new Set<(next: CatStateName, prev: CatStateName) => void>();

  const guest = createGuestMotion();
  const cur: CatPose = { x: 0, y: 0, z: 0, facing: 0, scale: CAT_VIEW_SCALE };
  const target = { x: 0, y: 0, z: 0, facing: 0 };
  let hasPose = false;
  let clock = 0;
  let lastMoveAt = 0;
  let speed = 0;
  let attached: Object3D | null = null;
  const worldPos = new Vector3();
  const worldDir = new Vector3();
  let disposed = false;

  const play = (clip: CatClip, loop: boolean, timeScale: number) => {
    const next = actionOf(clip);
    if (!next) return;
    if (current?.action === next && current.loop === loop) {
      next.timeScale = timeScale;
      return;
    }
    next.reset();
    next.setLoop(loop ? LoopRepeat : LoopOnce, Infinity);
    next.clampWhenFinished = !loop;
    next.timeScale = timeScale;
    next.play();
    if (current && current.action !== next) {
      const floor = FLOOR_CLIPS.has(current.clip) || FLOOR_CLIPS.has(clip);
      const fade = floor ? 0.35 : 0.18;
      current.action.crossFadeTo(next, fade, false);
      if (clip === 'wailFollow') wailHead?.reset().fadeIn(fade).play();
      else if (current.clip === 'wailFollow') wailHead?.fadeOut(fade);
    }
    current = { clip, action: next, loop };
  };

  const applyPose = (dtMs: number) => {
    const at = guest.update(cur, state, dtMs);
    body.position.set(at.x, at.y, at.z);
    body.rotation.y = at.facing;
    body.scale.setScalar(at.scale);
    blob.position.set(at.x, at.y + 0.01, at.z);
  };

  const refreshClip = () => {
    const posed = guest.clip(state);
    if (posed) {
      play(posed, true, 1);
      return;
    }
    if (afterOnce) {
      play((afterOnce === 'idle' && guest.clip('idle')) || afterOnce, true, 1);
      return;
    }
    const pick = catClipFor(state, forcedSpeed ?? speed, current?.clip);
    play(pick.clip, pick.loop, pick.timeScale);
  };

  play('idle', true, 1);

  return {
    root,
    get state() {
      return state;
    },
    get clip() {
      return current?.clip ?? 'idle';
    },
    setState(next, opts = {}) {
      forcedSpeed = opts.speed;
      if (next === state) return;
      const prev = state;
      state = next;
      afterOnce = null;
      refreshClip();
      for (const cb of listeners) cb(next, prev);
    },
    setPose(pos, y, facing) {
      if (!hasPose) {
        Object.assign(cur, { x: pos.x, y, z: pos.z, facing });
        hasPose = true;
      } else {
        const d = Math.hypot(pos.x - target.x, pos.z - target.z);
        if (d > 1e-4) {
          const dt = Math.max(16, clock - lastMoveAt);
          const inst = d / (dt / 1000);
          speed += (Math.min(inst, 12) - speed) * Math.min(1, dt / SPEED_TAU_MS);
          lastMoveAt = clock;
        }
      }
      Object.assign(target, { x: pos.x, y, z: pos.z, facing });
      if (Math.hypot(target.x - cur.x, target.z - cur.z) > SNAP_DIST) Object.assign(cur, target);
      if (!attached) applyPose(0);
    },
    resetPose() {
      hasPose = false;
      speed = 0;
      guest.reset();
    },
    attachTo(anchor) {
      if (anchor === attached) return;
      attached = anchor;
      if (anchor) {
        anchor.add(body);
        body.position.set(0, 0, 0);
        body.rotation.set(0, 0, 0);
        body.scale.setScalar(CAT_HELD_SCALE);
        blob.visible = false;
      } else {
        // 붙어 있던 높이·방향에서 땅으로 부드럽게 내려온다
        body.getWorldPosition(worldPos);
        body.getWorldDirection(worldDir);
        Object.assign(cur, worldPos, { facing: Math.atan2(worldDir.x, worldDir.z) });
        root.add(body);
        blob.visible = true;
        guest.resume({ ...cur, scale: CAT_HELD_SCALE });
        applyPose(0);
      }
    },
    setGuestSpot: (spot) => guest.set(spot),
    bodyPoints() {
      for (const { bone, tip, at } of bodyPoints) {
        bone.updateWorldMatrix(true, false);
        bone.localToWorld(at.set(0, tip, 0));
      }
      return bodyAt;
    },
    onStateChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    update(dtMs) {
      if (disposed) return;
      clock += dtMs;
      if (clock - lastMoveAt > STILL_AFTER_MS) speed *= Math.exp(-dtMs / SPEED_TAU_MS);
      if (!attached && hasPose) {
        const k = 1 - Math.exp(-dtMs / POSE_TAU_MS);
        cur.x += (target.x - cur.x) * k;
        cur.y += (target.y - cur.y) * k;
        cur.z += (target.z - cur.z) * k;
        cur.facing = smoothAngle(cur.facing, target.facing, 1 - Math.exp(-dtMs / FACING_TAU_MS));
        applyPose(dtMs);
      }
      if (current && !current.loop && !afterOnce) {
        const len = current.action.getClip().duration;
        if (current.action.time >= len - 1e-3) afterOnce = AFTER_ONCE[current.clip] ?? 'idle';
      }
      refreshClip();
      mixer.update(dtMs / 1000);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      listeners.clear();
      mixer.stopAllAction();
      if (attached) root.add(body);
      attached = null;
      // 씅질이 glb 원본은 앱 내내 캐시: 복제본과 복제한 털 재질만 해제된다
      disposeObject(root);
      costume?.unload();
    },
  };
}
