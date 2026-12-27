import {
  AnimationClip,
  AnimationMixer,
  Bone,
  BufferGeometry,
  Frustum,
  Group,
  LoopOnce,
  LoopRepeat,
  Matrix4,
  Object3D,
  Quaternion,
  QuaternionKeyframeTrack,
  Skeleton,
  SkinnedMesh,
  Sphere,
  Vector3,
  VectorKeyframeTrack,
  type AnimationAction,
  type Camera,
} from 'three';
import { onIce } from '@psv/game-core';
import {
  EMOTES,
  groundHeight,
  INTERACTION_IDS,
  PLAYER_WALK_SPEED,
  isExclusiveInteraction,
  type BodyPart,
  type EmoteClip,
  type ExclusiveInteractionId,
  type Gender,
  type MapDef,
  type Outfit,
} from '@psv/shared';
import { loadGltf } from '../assets';
import { disposeObject } from '../dispose';
import { createBlobShadows } from '../engine';
import {
  createSeatMotion,
  type LabelLie,
  type SeatActivity,
  type SeatMotion,
  type SeatPlace,
} from './seating';
import { SWING_ROPE_X } from './swing';
import { createJumpMotion, type JumpMotion, type JumpPose } from './jumpMotion';
import { createJumpPoser } from './jumpPose';
import { createCrowd, type Crowd } from './crowd';
import {
  armGeometry,
  buildResidentGeometry,
  cloneRig,
  outfitLook,
  residentMaterial,
  residentTemplate,
} from './residentModel';

export type ResidentClip =
  | 'idle'
  | 'walk'
  | 'run'
  | 'walkWithCat'
  | 'hold'
  | 'holdWalk'
  | 'skate'
  | 'sit'
  | 'chair'
  | 'swing'
  | 'lie'
  | 'cheer'
  | 'give'
  | 'pat'
  | 'pet'
  | 'wave'
  | 'bitten';
export type ExclusiveKind = '' | ExclusiveInteractionId;
/** 씅질이를 올리고 쉬는 자세. 이름은 그때의 씅질이 상태와 같다 */
export type RestKind = 'lapSit' | 'bellyNap';
export type ResidentActivity = ExclusiveKind | RestKind | SeatActivity;

export const residentUrl = (gender: Gender) => `/models/resident-${gender}.glb`;

// 제자리 걸음 클립의 자연 속도(m/s)
const NATURAL_SPEED = { walk: 3.9, run: 6.2, walkWithCat: 1.1 } as const;
// 달릴 때 상체를 앞으로 기울이는 각도(라디안)
const RUN_LEAN = 0.22;
const MOVE_MIN_SPEED = 0.3;
// 걷기 속도로 가는 주민은 walk 클립이어야 하므로 그보다 위에 둔다. 빙판에서 막 나온 속도(× ICE_SPEED_FACTOR)보다도 위다
const RUN_MIN_SPEED = PLAYER_WALK_SPEED + 1.3;
// 남의 속도는 어림값이라 흔들린다. 한 번 달리면 이보다 느려져야 걷는다
const RUN_KEEP_SPEED = PLAYER_WALK_SPEED + 0.5;
// 빙판에서는 발을 이만큼만 놀리고 나머지는 미끄러져 간다. 느려질수록 발도 멎는다
const SKATE_CADENCE = 0.3;
// 빙판에서 균형을 잡는 팔: 옆으로 벌린 정도(라디안, 0 = 수평)와 번갈아 오르내리는 폭
const SKATE_ARM = { drop: 0.35, sway: 0.3 } as const;
// 산책 걸음(walkWithCat)이 너무 빨리 돌면 어색해서 이보다 빠르면 보통 걷기로
const WALK_WITH_CAT_MAX_SPEED = 2.2;
const MIN_TIME_SCALE = 0.6;
const MAX_TIME_SCALE = 1.8;
const ONCE_CLIPS: ReadonlySet<ResidentClip> = new Set(['give', 'pat', 'pet', 'wave', 'bitten']);
// 반복 클립을 이모트로 쓸 때 유지 시간
const HOLD_MS: Partial<Record<ResidentClip, number>> = { sit: 4000, cheer: 2000 };
const FLOOR_CLIPS: ReadonlySet<ResidentClip> = new Set(['sit', 'chair', 'swing', 'pat', 'pet']);
const REST_CLIPS: Readonly<Record<RestKind, ResidentClip>> = { lapSit: 'sit', bellyNap: 'lie' };
/** 움직이기 전까지 이어지는 자세 */
const STILL_CLIPS: Readonly<Record<RestKind | SeatActivity, ResidentClip>> = {
  ...REST_CLIPS,
  floorSeat: 'sit',
  chairSeat: 'chair',
  bedSeat: 'lie',
  bedSitUp: 'sit',
  swingSeat: 'swing',
};
// 바닥에 뻗은 다리를 의자에서 늘어뜨리는 무릎 각도
const CHAIR_KNEE = 1.4;
// 그네에 탄 자세: 판에 얹은 엉덩이, 뒤로 젖힌 몸, 줄을 잡은 손(엉덩이 아래 앉는 면 기준)
const SWING = { hipsZ: -0.04, lean: 0.22, knee: 1.15, handY: 0.82, foreArm: 0.22 } as const;
// 누운 자세: 등이 땅에 닿는 높이, 몸 가운데가 서 있던 자리에 오는 거리, 배 위 씅질이를 보게 고개를 드는 각도
const LIE = { height: 0.17, shift: 0.9, headTilt: 0.45 } as const;
// 배 위 자리. 누우면 머리가 -Z 쪽이라 씅질이를 반대로 돌려 얼굴을 마주 보게 한다
const BELLY_ANCHOR = [0, 0.31, 0.2] as const;
// 이름표를 붙이는 높이(모자 포함 머리 위)
export const RESIDENT_LABEL_HEIGHT = 2.2;
// 씅질이를 붙이는 자리(루트 기준): hold 받침·sit 무릎. hold 받침은 만들 때 엉덩이 뼈 기준으로 환산해 B_Hips에 붙인다
const ANCHORS: Record<
  Gender,
  { held: [number, number, number]; lapSit: [number, number, number] }
> = {
  male: { held: [0, 1.0, 0.37], lapSit: [0, 0.28, 0.36] },
  female: { held: [0, 0.98, 0.37], lapSit: [0, 0.27, 0.36] },
};
const MARK_NODES: Readonly<Record<BodyPart, string>> = {
  leftArm: 'Mark_leftArm',
  rightArm: 'Mark_rightArm',
  leftLeg: 'Mark_leftLeg',
  rightLeg: 'Mark_rightLeg',
  neck: 'Mark_neck',
};

// holdWalk에서 walk 값을 쓰는 뼈(다리·엉덩이·루트). 나머지(상체)는 hold 자세로 굳힌다
const HOLD_WALK_LOWER_BONE = /^B_(Root|Hips|Leg|Shin|Foot)/;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

const isRest = (a: string): a is RestKind => a in REST_CLIPS;
const isStill = (a: ResidentActivity): a is RestKind | SeatActivity => a in STILL_CLIPS;

/** 씅질이가 주민 위에서 쉬는 상태면 그 주민의 자세 */
export const restKindOf = (catState: string): RestKind | null =>
  isRest(catState) ? catState : null;

/** 이동 속도·활동 → 기본 클립과 재생 속도(발 미끄러짐을 줄이게 자연 속도에 맞춤) */
export function residentClipFor(s: {
  speed: number;
  activity: ResidentActivity;
  ice?: boolean;
  /** 지금 달리는 동작 중 */
  running?: boolean;
}): {
  clip: ResidentClip;
  timeScale: number;
} {
  if (s.ice && s.speed >= MOVE_MIN_SPEED)
    return {
      clip: s.activity === 'hold' ? 'holdWalk' : 'skate',
      timeScale: (s.speed / NATURAL_SPEED.walk) * SKATE_CADENCE,
    };
  const scale = (natural: number) => clamp(s.speed / natural, MIN_TIME_SCALE, MAX_TIME_SCALE);
  if (s.activity === 'hold')
    return s.speed < MOVE_MIN_SPEED
      ? { clip: 'hold', timeScale: 1 }
      : { clip: 'holdWalk', timeScale: scale(NATURAL_SPEED.walk) };
  if (s.speed < MOVE_MIN_SPEED)
    return { clip: isStill(s.activity) ? STILL_CLIPS[s.activity] : 'idle', timeScale: 1 };
  if (s.activity === 'walk' && s.speed <= WALK_WITH_CAT_MAX_SPEED)
    return { clip: 'walkWithCat', timeScale: scale(NATURAL_SPEED.walkWithCat) };
  if (s.speed >= (s.running ? RUN_KEEP_SPEED : RUN_MIN_SPEED))
    return { clip: 'run', timeScale: scale(NATURAL_SPEED.run) };
  return { clip: 'walk', timeScale: scale(NATURAL_SPEED.walk) };
}

/** 안고 걷는 클립: 다리·엉덩이는 walk 트랙, 상체는 hold 첫 프레임으로 고정하고 길이는 walk와 같다 */
export function composeHoldWalk(walk: AnimationClip, hold: AnimationClip): AnimationClip {
  const tracks = walk.tracks.filter((t) => HOLD_WALK_LOWER_BONE.test(t.name)).map((t) => t.clone());
  for (const t of hold.tracks) {
    if (HOLD_WALK_LOWER_BONE.test(t.name)) continue;
    const size = t.getValueSize();
    const first = t.values.slice(0, size);
    const pinned = t.clone();
    pinned.times = new Float32Array([0, walk.duration]);
    pinned.values = new Float32Array([...first, ...first]);
    tracks.push(pinned);
  }
  return new AnimationClip('holdWalk', walk.duration, tracks);
}

/** 빙판 클립: 다리는 walk를 따르고 두 팔은 옆으로 벌려 번갈아 오르내린다 */
export function composeSkate(walk: AnimationClip): AnimationClip {
  const tracks = walk.tracks
    .filter((t) => !/^B_(Fore)?Arm[LR]\.quaternion$/.test(t.name))
    .map((t) => t.clone());
  const { drop, sway } = SKATE_ARM;
  for (const [side, sign] of [
    ['L', 1],
    ['R', -1],
  ] as const) {
    const pose = (lift: number) =>
      new Quaternion()
        .setFromUnitVectors(
          ARM_REST,
          new Vector3(sign * Math.cos(lift - drop), Math.sin(lift - drop), 0.15).normalize(),
        )
        .toArray();
    const [up, down] = [pose(sign * sway), pose(-sign * sway)];
    tracks.push(
      new QuaternionKeyframeTrack(
        `B_Arm${side}.quaternion`,
        [0, walk.duration / 2, walk.duration],
        [...up, ...down, ...up],
      ),
      new QuaternionKeyframeTrack(`B_ForeArm${side}.quaternion`, [0], [0, 0, 0, 1]),
    );
  }
  return new AnimationClip('skate', walk.duration, tracks);
}

/** 달리기 클립: glb의 run은 상체가 곧아서 몸을 앞으로 기울이고, 고개는 앞을 보게 조금 되돌린다 */
export function composeRun(run: AnimationClip): AnimationClip {
  const tracks = run.tracks.map((t) => t.clone());
  const q = new Quaternion();
  for (const [bone, angle] of [
    ['B_Spine', RUN_LEAN],
    ['B_Head', -RUN_LEAN * 0.7],
  ] as const) {
    const tilt = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), angle);
    const values = tracks.find((t) => t.name === `${bone}.quaternion`)?.values;
    for (let i = 0; values && i < values.length; i += 4)
      q.fromArray(values, i).premultiply(tilt).toArray(values, i);
  }
  return new AnimationClip('run', run.duration, tracks);
}

/** 루트 기준 받침 위치 → hold 자세의 엉덩이 뼈 기준(엉덩이 회전은 항등이라 위치 차만 뺀다) */
export function heldOffsetFromHips(
  rootOffset: readonly [number, number, number],
  hold: AnimationClip,
): [number, number, number] | null {
  const hips = hold.tracks.find((t) => t.name === 'B_Hips.position');
  if (!hips) return null;
  const [hx = 0, hy = 0, hz = 0] = hips.values;
  return [rootOffset[0] - hx, rootOffset[1] - hy, rootOffset[2] - hz];
}

/** 하늘을 보고 똑바로 누운 클립: 서 있는 idle을 통째로 뒤로 눕히고 고개만 살짝 든다 */
export function composeLie(idle: AnimationClip): AnimationClip {
  const tracks = idle.tracks
    .filter((t) => !/^B_(Root|Head)\.(position|quaternion)$/.test(t.name))
    .map((t) => t.clone());
  const headAt = idle.tracks.find((t) => t.name === 'B_Head.position');
  if (headAt) tracks.push(headAt.clone());
  const tilt = (rad: number) => [Math.sin(rad / 2), 0, 0, Math.cos(rad / 2)];
  tracks.push(
    new VectorKeyframeTrack('B_Root.position', [0], [0, LIE.height, LIE.shift]),
    new QuaternionKeyframeTrack('B_Root.quaternion', [0], tilt(-Math.PI / 2)),
    new QuaternionKeyframeTrack('B_Head.quaternion', [0], tilt(LIE.headTilt)),
  );
  return new AnimationClip('lie', idle.duration, tracks);
}

/** 의자에 앉은 클립: 바닥에 앉은 sit에서 무릎만 굽힌다 */
export function composeChair(sit: AnimationClip): AnimationClip {
  const knee = [Math.sin(CHAIR_KNEE / 2), 0, 0, Math.cos(CHAIR_KNEE / 2)];
  const tracks = sit.tracks
    .filter((t) => !/^B_Shin[LR]\.quaternion$/.test(t.name))
    .map((t) => t.clone());
  for (const side of ['L', 'R'])
    tracks.push(new QuaternionKeyframeTrack(`B_Shin${side}.quaternion`, [0], knee));
  return new AnimationClip('chair', sit.duration, tracks);
}

const ARM_REST = new Vector3(0, 1, 0);

/** 어깨에서 손까지 닿게 위팔·아래팔을 굽힌다. 팔꿈치는 pole 쪽으로 나간다. 뼈는 자기 +y로 뻗는다 */
export function reachArm(
  shoulder: Vector3,
  hand: Vector3,
  pole: Vector3,
  upper: number,
  fore: number,
) {
  const to = hand.clone().sub(shoulder);
  const d = clamp(to.length(), Math.abs(upper - fore) + 0.01, upper + fore - 0.001);
  to.normalize();
  const along = (upper * upper - fore * fore + d * d) / (2 * d);
  const side = pole.clone().addScaledVector(to, -pole.dot(to)).normalize();
  const elbow = to
    .clone()
    .multiplyScalar(along)
    .addScaledVector(side, Math.sqrt(Math.max(0, upper * upper - along * along)));
  const armQ = new Quaternion().setFromUnitVectors(ARM_REST, elbow.clone().normalize());
  const foreDir = to
    .multiplyScalar(d)
    .sub(elbow)
    .normalize()
    .applyQuaternion(armQ.clone().invert());
  return { arm: armQ, foreArm: new Quaternion().setFromUnitVectors(ARM_REST, foreDir) };
}

// 던지는 팔: 머리 뒤로 젖혔다가 앞으로 뻗는다(어깨에서 손으로 가는 방향)
const THROW_MS = 380;
const ARM_BACK = new Quaternion().setFromUnitVectors(
  ARM_REST,
  new Vector3(-0.25, 0.85, -0.5).normalize(),
);
const ARM_FRONT = new Quaternion().setFromUnitVectors(
  ARM_REST,
  new Vector3(0.1, 0.05, 1).normalize(),
);
const FORE_STRAIGHT = new Quaternion();
const swingQ = new Quaternion();

/**
 * 클립이 정한 팔(arm·fore)에 던지는 동작을 덮는다(t 0~1). 던지기 클립이 glb에 없고 한 번짜리 클립은 걸으면 끊겨서 뼈를 직접 돌린다.
 * 눈덩이가 누르는 즉시 나가므로 젖힌 자세에서 시작해 바로 휘두른다
 */
function poseThrow(arm: Quaternion, fore: Quaternion, t: number): void {
  const swing = clamp(t / 0.35, 0, 1);
  const weight = 1 - clamp((t - 0.55) / 0.45, 0, 1);
  arm.slerp(swingQ.slerpQuaternions(ARM_BACK, ARM_FRONT, swing), weight);
  fore.slerp(FORE_STRAIGHT, weight);
}

/** 그네에 탄 클립: 앉은 몸을 뒤로 젖히고 두 손으로 줄을 잡는다 */
export function composeSwing(sit: AnimationClip): AnimationClip {
  const first = (name: string) => sit.tracks.find((t) => t.name === name)?.values ?? [];
  const [, hipsY = 0] = first('B_Hips.position');
  const [, spineY = 0] = first('B_Spine.position');
  const [, upper = 0] = first('B_ForeArmL.position');
  const tilt = (rad: number) => new Quaternion(Math.sin(rad / 2), 0, 0, Math.cos(rad / 2));
  const spine = tilt(-SWING.lean);
  const turns: Record<string, Quaternion> = { B_Spine: spine, B_Head: tilt(SWING.lean) };
  for (const [side, sign] of [
    ['L', 1],
    ['R', -1],
  ] as const) {
    const [x = 0, y = 0, z = 0] = first(`B_Arm${side}.position`);
    // 손이 닿을 곳을 몸통 뼈 기준으로 옮긴다
    const hand = new Vector3(sign * SWING_ROPE_X, SWING.handY - hipsY - spineY, -SWING.hipsZ);
    hand.applyQuaternion(spine.clone().invert());
    const { arm, foreArm } = reachArm(
      new Vector3(x, y, z),
      hand,
      new Vector3(sign * 0.5, -1, -0.2),
      upper,
      SWING.foreArm,
    );
    turns[`B_Arm${side}`] = arm;
    turns[`B_ForeArm${side}`] = foreArm;
    turns[`B_Shin${side}`] = tilt(SWING.knee);
  }
  const tracks = sit.tracks
    .filter((t) => t.name !== 'B_Hips.position' && !(t.name.replace('.quaternion', '') in turns))
    .map((t) => t.clone());
  tracks.push(new VectorKeyframeTrack('B_Hips.position', [0], [0, hipsY, SWING.hipsZ]));
  for (const [bone, q] of Object.entries(turns))
    tracks.push(new QuaternionKeyframeTrack(`${bone}.quaternion`, [0], q.toArray()));
  return new AnimationClip('swing', sit.duration, tracks);
}

/** 앉은 채 하는 동작: 다리·엉덩이는 앉은 자세로 굳히고 상체만 동작을 따른다 */
function composeSeatedGesture(seated: AnimationClip, gesture: AnimationClip): AnimationClip {
  const upper = gesture.tracks
    .filter((t) => !HOLD_WALK_LOWER_BONE.test(t.name))
    .map((t) => t.clone());
  const lower = seated.tracks
    .filter((t) => HOLD_WALK_LOWER_BONE.test(t.name))
    .map((t) => {
      const pinned = t.clone();
      pinned.times = new Float32Array([0]);
      pinned.values = t.values.slice(0, t.getValueSize());
      return pinned;
    });
  return new AnimationClip(`${seated.name}+${gesture.name}`, gesture.duration, [
    ...lower,
    ...upper,
  ]);
}

// 합성 클립은 glb(걷기 클립 객체)마다 한 번만 만들어 모든 주민이 나눠 쓴다
const holdWalkCache = new WeakMap<AnimationClip, AnimationClip>();
const runCache = new WeakMap<AnimationClip, AnimationClip>();
const skateCache = new WeakMap<AnimationClip, AnimationClip>();
const lieCache = new WeakMap<AnimationClip, AnimationClip>();
const chairCache = new WeakMap<AnimationClip, AnimationClip>();
const swingCache = new WeakMap<AnimationClip, AnimationClip>();
const seatedGestureCache = new WeakMap<AnimationClip, WeakMap<AnimationClip, AnimationClip>>();

function holdWalkClip(walk: AnimationClip, hold: AnimationClip): AnimationClip {
  let clip = holdWalkCache.get(walk);
  if (!clip) {
    clip = composeHoldWalk(walk, hold);
    holdWalkCache.set(walk, clip);
  }
  return clip;
}

function skateClip(walk: AnimationClip): AnimationClip {
  let clip = skateCache.get(walk);
  if (!clip) {
    clip = composeSkate(walk);
    skateCache.set(walk, clip);
  }
  return clip;
}

function runClip(run: AnimationClip): AnimationClip {
  let clip = runCache.get(run);
  if (!clip) {
    clip = composeRun(run);
    runCache.set(run, clip);
  }
  return clip;
}

function lieClip(idle: AnimationClip): AnimationClip {
  let clip = lieCache.get(idle);
  if (!clip) {
    clip = composeLie(idle);
    lieCache.set(idle, clip);
  }
  return clip;
}

function chairClip(sit: AnimationClip): AnimationClip {
  let clip = chairCache.get(sit);
  if (!clip) {
    clip = composeChair(sit);
    chairCache.set(sit, clip);
  }
  return clip;
}

function swingClip(sit: AnimationClip): AnimationClip {
  let clip = swingCache.get(sit);
  if (!clip) {
    clip = composeSwing(sit);
    swingCache.set(sit, clip);
  }
  return clip;
}

export function seatedGestureClip(seated: AnimationClip, gesture: AnimationClip): AnimationClip {
  const made = seatedGestureCache.get(seated) ?? new WeakMap<AnimationClip, AnimationClip>();
  seatedGestureCache.set(seated, made);
  let clip = made.get(gesture);
  if (!clip) {
    clip = composeSeatedGesture(seated, gesture);
    made.set(gesture, clip);
  }
  return clip;
}

/** emoteAt이 바뀌었고 동작이 있는 이모트면 그 클립. 처음 보는 주민(prevAt=null)의 지난 이모트는 재생하지 않는다 */
export function emoteClipToPlay(
  prevAt: number | null,
  emote: string,
  emoteAt: number,
): EmoteClip | null {
  if (prevAt === null || emoteAt === prevAt) return null;
  return EMOTES.find((e) => e.id === emote)?.clip ?? null;
}

const FULL_ANIMATION_DIST = 25;
export type AnimationTier = 'full' | 'reduced' | 'none';

/** 화면 밖이면 애니메이션 갱신 생략, 25m 밖이면 낮은 빈도로 */
export function animationTier(distance: number, inView: boolean): AnimationTier {
  if (!inView) return 'none';
  return distance > FULL_ANIMATION_DIST ? 'reduced' : 'full';
}

export interface PlayOptions {
  /** 반복 클립을 이만큼 유지한 뒤 이동 클립으로 돌아간다(sit 4초, cheer 2초가 기본) */
  durationMs?: number;
  timeScale?: number;
}

export interface ResidentView {
  /** 맵 좌표 그대로 position·rotation.y를 넣는다. rotation.x는 그네의 기울기(회전 순서 YXZ) */
  readonly root: Group;
  readonly gender: Gender;
  setOutfit(outfit: Outfit): void;
  /** 매 프레임(또는 변할 때) 이동 속도 m/s와 활동 → idle/walk/run/walkWithCat/hold(안고 걸으면 holdWalk)/sit/chair/lie. ice = 빙판 위 */
  setLocomotion(speed: number, activity?: ResidentActivity, ice?: boolean): void;
  /** 앉거나 누워 쉬는 중인지(움직이면 바로 false). 이때만 씅질이를 무릎·배에 붙인다 */
  readonly resting: boolean;
  /** 누워 있는지 */
  readonly lying: boolean;
  /** 한 번 하는 동작(이모트·give·pat·pet·bitten). 끝나면 이동 클립으로 돌아간다. 움직이기 시작하면 끊긴다. 앉아 있으면 상체만 움직이고, 누워 있으면 무시한다 */
  play(clip: ResidentClip, opts?: PlayOptions): void;
  update(dtMs: number): void;
  /** 오른팔로 한 번 던진다. 걷는 중에도 이어지고, 앉거나 누워 있으면 무시한다 */
  throwArm(): void;
  /** 뛰는 자세(매 프레임). 몸을 띄우는 것은 root의 높이로 한다 */
  setJump(pose: JumpPose): void;
  /** 달리는 동작 중 */
  readonly running: boolean;
  /** 발이 떠 있다 */
  readonly airborne: boolean;
  /** 땅에서 뜬 높이(m) */
  readonly jumpHeight: number;
  /** 몸을 화면에 그릴지. 끄면 그림자만 남는다(1인칭의 내 몸) */
  showBody(shown: boolean): void;
  /** 지금 입은 것. 갈아입으면 다른 객체가 된다 */
  readonly wearing: object;
  /** 지금 입은 옷의 오른팔만(1인칭의 손). 부른 쪽이 해제한다 */
  armGeometry(): BufferGeometry;
  bone(name: string): Object3D | undefined;
  /** 자국 데칼을 붙일 빈 노드(+Z가 피부 바깥) */
  markNode(part: BodyPart): Object3D | undefined;
  /** 씅질이를 붙이는 자리: held = 안은 팔 위, lapSit = 앉은 무릎 위, bellyNap = 누운 배 위 */
  anchor(kind: 'held' | RestKind): Object3D;
  dispose(): void;
}

/**
 * 주민 한 명. glb는 앱 내내 캐시하고, 보이는 파츠만 합친 스킨 메시 하나(드로우콜 1)를 만든다.
 * crowd를 주면 몸은 그쪽이 다른 주민들과 함께 그리고, 여기서는 뼈와 동작만 맡는다.
 * 그림자는 넣지 않는다(혼자 쓸 때는 createBlobShadow(0.4)를 root에 붙인다. AvatarManager는 한꺼번에 그린다).
 */
export async function createResidentView(
  gender: Gender,
  outfit: Outfit,
  crowd?: Crowd,
): Promise<ResidentView> {
  const gltf = await loadGltf(residentUrl(gender));
  const template = residentTemplate(gltf);
  const clips = new Map<string, AnimationClip>(gltf.animations.map((c) => [c.name, c]));
  const walkClip = clips.get('walk');
  const holdClip = clips.get('hold');
  if (walkClip && holdClip) clips.set('holdWalk', holdWalkClip(walkClip, holdClip));
  if (walkClip) clips.set('skate', skateClip(walkClip));
  const glbRun = clips.get('run');
  if (glbRun) clips.set('run', runClip(glbRun));
  const idleClip = clips.get('idle');
  if (idleClip) clips.set('lie', lieClip(idleClip));
  const sitClip = clips.get('sit');
  if (sitClip) clips.set('chair', chairClip(sitClip)).set('swing', swingClip(sitClip));

  const root = new Group();
  root.name = `Resident_${gender}`;
  // 바라보는 쪽을 기준으로 앞뒤로 기운다(그네)
  root.rotation.order = 'YXZ';
  const rig = cloneRig(template.rig);
  root.add(rig);
  const bones = template.boneNames
    .map((name) => rig.getObjectByName(name))
    .filter((b): b is Bone => b instanceof Bone);

  // 루트가 원점일 때 묶어야 뼈 역행렬이 리그 기준이 된다
  root.updateMatrixWorld(true);
  const body = crowd?.join(root, bones, template);
  const mesh = body ? null : new SkinnedMesh(new BufferGeometry(), residentMaterial());
  if (mesh) {
    mesh.name = 'ResidentMesh';
    root.add(mesh);
    mesh.bind(new Skeleton(bones), mesh.matrixWorld);
  }
  let look = outfitLook(outfit);
  const wear = (next: Outfit) => {
    look = outfitLook(next);
    body?.wear(look);
    if (!mesh) return;
    mesh.geometry.dispose();
    mesh.geometry = buildResidentGeometry(template, look);
    mesh.computeBoundingSphere();
  };
  wear(outfit);

  const anchors = {
    held: new Object3D(),
    lapSit: new Object3D(),
    bellyNap: new Object3D(),
  };
  anchors.held.name = 'AnchorHeld';
  anchors.lapSit.name = 'AnchorLap';
  anchors.lapSit.position.set(...ANCHORS[gender].lapSit);
  anchors.bellyNap.name = 'AnchorBelly';
  anchors.bellyNap.position.set(...BELLY_ANCHOR);
  anchors.bellyNap.rotation.y = Math.PI;
  root.add(anchors.lapSit, anchors.bellyNap);
  // 걸을 때 엉덩이가 들썩이는 만큼 팔도 움직이므로 받침도 엉덩이를 따라가야 씅질이가 팔 위에 붙어 있다
  const hipsBone = rig.getObjectByName('B_Hips');
  const heldInHips = holdClip ? heldOffsetFromHips(ANCHORS[gender].held, holdClip) : null;
  if (hipsBone && heldInHips) {
    anchors.held.position.set(...heldInHips);
    hipsBone.add(anchors.held);
  } else {
    anchors.held.position.set(...ANCHORS[gender].held);
    root.add(anchors.held);
  }

  const mixer = new AnimationMixer(rig);
  const actions = new Map<string, AnimationAction>();
  const action = (name: ResidentClip) => {
    let a = actions.get(name);
    const clip = clips.get(name);
    if (!a && clip) {
      a = mixer.clipAction(clip);
      actions.set(name, a);
    }
    return a;
  };

  let current: { clip: ResidentClip; action: AnimationAction } | null = null;
  let base: { clip: ResidentClip; timeScale: number } = { clip: 'idle', timeScale: 1 };
  let overlayMs = 0;
  /** 하고 있는 한 번짜리 동작 */
  let overlay: ResidentClip | null = null;
  let resting = false;
  let disposed = false;
  const armR = rig.getObjectByName('B_ArmR');
  const foreArmR = rig.getObjectByName('B_ForeArmR');
  const clipArm = new Quaternion();
  const clipForeArm = new Quaternion();
  let throwMs = 0;
  const jumpPoser = createJumpPoser(rig);
  const jumping = { airborne: false, height: 0, tuck: 0, crouch: 0 };

  const fadeFor = (a: ResidentClip, b: ResidentClip) => {
    if (a === 'lie' || b === 'lie') return 0.45;
    return FLOOR_CLIPS.has(a) || FLOOR_CLIPS.has(b) ? 0.3 : 0.18;
  };

  const switchTo = (clip: ResidentClip, timeScale: number, once: boolean, next = action(clip)) => {
    if (!next) return;
    if (current?.action === next && !once) {
      next.timeScale = timeScale;
      return;
    }
    next.reset();
    next.setLoop(once ? LoopOnce : LoopRepeat, Infinity);
    next.clampWhenFinished = once;
    next.timeScale = timeScale;
    next.play();
    if (current && current.action !== next)
      current.action.crossFadeTo(next, fadeFor(current.clip, clip), false);
    current = { clip, action: next };
  };

  /** 지금 앉은 자세에 상체 동작을 얹은 클립 */
  const seatedAction = (gesture: ResidentClip) => {
    const seated = clips.get(base.clip);
    const move = clips.get(gesture);
    if (!seated || !move) return undefined;
    const name = `${base.clip}+${gesture}`;
    let a = actions.get(name);
    if (!a) {
      a = mixer.clipAction(seatedGestureClip(seated, move));
      actions.set(name, a);
    }
    return a;
  };

  const startOverlay = (clip: ResidentClip, timeScale: number) => {
    overlay = clip;
    const next = resting ? seatedAction(clip) : action(clip);
    if (current?.action === next) next?.reset();
    switchTo(clip, timeScale, ONCE_CLIPS.has(clip), next);
  };

  switchTo('idle', 1, false);

  return {
    root,
    gender,
    setOutfit: wear,
    get resting() {
      return resting;
    },
    get lying() {
      return resting && base.clip === 'lie';
    },
    setLocomotion(speed, activity = '', ice = false) {
      const moving = speed >= MOVE_MIN_SPEED;
      const was = resting ? base.clip : null;
      base = residentClipFor({ speed, activity, ice, running: base.clip === 'run' });
      resting = !moving && isStill(activity);
      if ((resting && was !== base.clip) || (moving && activity !== 'hold')) overlay = null;
      // 앉은 채 물려 일어난 주민은 선 자세로 그 동작을 잇는다
      else if (overlay && was && !resting) startOverlay(overlay, 1);
      if (!overlay) switchTo(base.clip, base.timeScale, false);
    },
    play(clip, opts = {}) {
      // 앉아 있을 때 앉는 이모트나 누워서 하는 동작은 몸이 꼬인다
      if (resting && (base.clip === 'lie' || clip === 'sit')) return;
      const clipLen = (clips.get(clip)?.duration ?? 1) * 1000;
      const ts = opts.timeScale ?? 1;
      const once = ONCE_CLIPS.has(clip);
      overlayMs = opts.durationMs ?? (once ? clipLen / ts : (HOLD_MS[clip] ?? clipLen));
      startOverlay(clip, ts);
    },
    update(dtMs) {
      if (disposed) return;
      if (overlay) {
        overlayMs -= dtMs;
        if (overlayMs <= 0) {
          overlay = null;
          switchTo(base.clip, base.timeScale, false);
        }
      }
      const throwing = throwMs > 0 && armR && foreArmR;
      // 믹서는 값이 그대로인 뼈를 다시 쓰지 않으므로, 덮었던 팔을 클립의 자세로 돌려놓고 넘긴다
      if (throwing) {
        armR.quaternion.copy(clipArm);
        foreArmR.quaternion.copy(clipForeArm);
      }
      jumpPoser.restore();
      mixer.update(dtMs / 1000);
      if (throwing) {
        clipArm.copy(armR.quaternion);
        clipForeArm.copy(foreArmR.quaternion);
      }
      jumpPoser.apply(jumping.tuck, jumping.crouch);
      if (throwing) {
        throwMs = Math.max(0, throwMs - dtMs);
        poseThrow(armR.quaternion, foreArmR.quaternion, 1 - throwMs / THROW_MS);
      }
    },
    throwArm() {
      if (resting || !armR || !foreArmR) return;
      if (throwMs === 0) {
        clipArm.copy(armR.quaternion);
        clipForeArm.copy(foreArmR.quaternion);
      }
      throwMs = THROW_MS;
    },
    setJump({ airborne, height, tuck, crouch }) {
      jumping.airborne = airborne;
      jumping.height = height;
      jumping.tuck = tuck;
      jumping.crouch = crouch;
    },
    get running() {
      return base.clip === 'run';
    },
    get airborne() {
      return jumping.airborne;
    },
    get jumpHeight() {
      return jumping.height;
    },
    showBody(shown) {
      // 그림자는 다른 층으로 그린다(pipeline)
      if (shown) mesh?.layers.enable(0);
      else mesh?.layers.disable(0);
    },
    get wearing() {
      return look;
    },
    armGeometry: () => armGeometry(template, look),
    bone: (name) => rig.getObjectByName(name),
    markNode: (part) => rig.getObjectByName(MARK_NODES[part]),
    anchor: (kind) => anchors[kind],
    dispose() {
      if (disposed) return;
      disposed = true;
      mixer.stopAllAction();
      body?.leave();
      // 재질은 모든 주민이 공유(공유 표시)라 건너뛰고, 이 주민의 지오메트리·스켈레톤만 해제된다
      disposeObject(root);
    },
  };
}

/** 방 상태에서 옮겨 담은 주민 한 명(스키마 객체에 직접 의존하지 않는다). x·z·ry는 부르는 쪽이 보간한 값 */
export interface ResidentSnapshot {
  id: string;
  nickname: string;
  gender: Gender;
  outfitTop: string;
  outfitBottom: string;
  /** '' = 모자 없음 */
  outfitHat: string;
  level: number;
  x: number;
  z: number;
  ry: number;
  chased: boolean;
  exclusive: string;
  /** 눈덩이를 미는 중 */
  pushing: boolean;
  /** 씅질이를 무릎·배에 올리고 쉬는 중이면 그 자세 */
  rest: RestKind | null;
  /** 가구에 앉거나 누웠으면 그 자리 */
  place: SeatPlace | null;
  emote: string;
  emoteAt: number;
}

export interface AvatarManager {
  readonly root: Group;
  /** 지금 방의 원격 주민 전체(매 프레임 불러도 된다). 목록에 없는 주민은 지운다 */
  sync(residents: Iterable<ResidentSnapshot>): void;
  /** 숨길(차단한) 주민 id */
  setBlocked(ids: Iterable<string>): void;
  get(id: string): ResidentView | undefined;
  /** 그 주민이 delayMs 뒤에 뛴다 */
  jump(id: string, delayMs: number): void;
  /** 이름표 자리(머리 위). 숨겼거나 아직 모델이 없으면 false */
  labelPosition(id: string, out: Vector3, lie: LabelLie): boolean;
  update(dtMs: number, camera: Camera): void;
  dispose(): void;
}

interface Entry {
  snap: ResidentSnapshot;
  outfitKey: string;
  view: ResidentView | null;
  lastEmoteAt: number | null;
  prev: { x: number; z: number } | null;
  speed: number;
  pendingMs: number;
  motion: SeatMotion;
  jump: JumpMotion;
}

const REDUCED_STEP_MS = 120;
const SPEED_TAU_MS = 150;
const BLOB_RADIUS = 0.4;

const outfitOf = (s: ResidentSnapshot): Outfit => ({
  top: s.outfitTop,
  bottom: s.outfitBottom,
  hat: s.outfitHat === '' ? null : s.outfitHat,
});
const keyOf = (s: ResidentSnapshot) =>
  `${s.gender}|${s.outfitTop}|${s.outfitBottom}|${s.outfitHat}`;
/** 서버 스냅샷의 문자열 → 독점 종류(모르는 값·독점이 아닌 상호작용은 '') */
export function exclusiveOf(id: string | undefined): ExclusiveKind {
  const known = INTERACTION_IDS.find((i) => i === id);
  return known !== undefined && isExclusiveInteraction(known) ? known : '';
}

/** onLand = 뛰었던 주민이 땅에 닿은 자리(매번 같은 객체) */
export function createAvatarManager(
  map: MapDef,
  onLand: (at: Readonly<{ x: number; y: number; z: number }>) => void,
): AvatarManager {
  const root = new Group();
  root.name = 'Avatars';
  const entries = new Map<string, Entry>();
  const seen = new Set<string>();
  let blocked = new Set<string>();
  let disposed = false;

  // 그림자는 모든 주민을 InstancedMesh 하나로(지오메트리·재질은 엔진 공용 블롭)
  const makeBlobs = (capacity: number) => {
    const im = createBlobShadows(capacity);
    im.name = 'AvatarBlobs';
    im.frustumCulled = false;
    im.count = 0;
    return im;
  };
  let blobs = makeBlobs(8);
  const crowd = createCrowd();
  root.add(blobs, crowd.root);

  const frustum = new Frustum();
  const projScreen = new Matrix4();
  const sphere = new Sphere(new Vector3(), 1.3);
  const camPos = new Vector3();
  const m = new Matrix4();
  const q = new Quaternion();
  const blobScale = new Vector3(BLOB_RADIUS * 2, 1, BLOB_RADIUS * 2);
  const p = new Vector3();
  const stand = { x: 0, y: 0, z: 0, ry: 0, tilt: 0 };

  const spawn = (id: string, e: Entry) => {
    const { gender } = e.snap;
    const key = e.outfitKey;
    void createResidentView(gender, outfitOf(e.snap), crowd).then(
      (view) => {
        const now = entries.get(id);
        if (disposed || now !== e || now.view) {
          view.dispose();
          return;
        }
        e.view = view;
        if (e.outfitKey !== key) view.setOutfit(outfitOf(e.snap));
        root.add(view.root);
      },
      () => {
        // 모델을 못 받으면 이 주민은 이름표 없이 비워 둔다(다음 sync에서 다시 시도하지 않음)
      },
    );
  };

  const remove = (id: string) => {
    const e = entries.get(id);
    if (!e) return;
    e.view?.dispose();
    entries.delete(id);
  };

  return {
    root,
    sync(residents) {
      seen.clear();
      for (const s of residents) {
        seen.add(s.id);
        let e = entries.get(s.id);
        if (e && e.snap.gender !== s.gender) {
          remove(s.id);
          e = undefined;
        }
        if (!e) {
          e = {
            snap: { ...s },
            outfitKey: keyOf(s),
            view: null,
            lastEmoteAt: null,
            prev: null,
            speed: 0,
            pendingMs: 0,
            motion: createSeatMotion(),
            jump: createJumpMotion(),
          };
          entries.set(s.id, e);
          spawn(s.id, e);
          e.lastEmoteAt = s.emoteAt;
          continue;
        }
        const key = keyOf(s);
        if (key !== e.outfitKey) {
          e.outfitKey = key;
          e.view?.setOutfit(outfitOf(s));
        }
        const clip = emoteClipToPlay(e.lastEmoteAt, s.emote, s.emoteAt);
        e.lastEmoteAt = s.emoteAt;
        if (clip) e.view?.play(clip);
        Object.assign(e.snap, s);
      }
      for (const id of entries.keys()) if (!seen.has(id)) remove(id);
    },
    setBlocked(ids) {
      blocked = new Set(ids);
    },
    get: (id) => entries.get(id)?.view ?? undefined,
    jump: (id, delayMs) => entries.get(id)?.jump.launchIn(delayMs),
    labelPosition(id, out, lie) {
      const e = entries.get(id);
      if (!e?.view || blocked.has(id)) return false;
      e.motion.labelAt(RESIDENT_LABEL_HEIGHT, out, lie);
      out.y += e.jump.height;
      return true;
    },
    update(dtMs, camera) {
      camera.updateMatrixWorld();
      projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(projScreen);
      camera.getWorldPosition(camPos);

      if (entries.size > blobs.instanceMatrix.count) {
        const capacity = Math.max(entries.size, blobs.instanceMatrix.count * 2);
        blobs.removeFromParent();
        blobs.dispose();
        blobs = makeBlobs(capacity);
        root.add(blobs);
      }

      let n = 0;
      for (const [id, e] of entries) {
        const view = e.view;
        if (!view) continue;
        const hidden = blocked.has(id);
        view.root.visible = !hidden;
        if (hidden) continue;
        const s = e.snap;
        stand.x = s.x;
        stand.y = groundHeight(map, s);
        stand.z = s.z;
        stand.ry = s.ry;
        e.motion.update(s.place, stand, dtMs, view.lying);
        const { at } = e.motion;
        if (e.jump.update(dtMs, false) && !s.place) onLand(stand);
        view.setJump(e.jump);
        const y = at.y + e.jump.height;
        view.root.position.set(at.x, y, at.z);
        view.root.rotation.set(at.tilt, at.ry, 0);

        // 보간된 위치 변화로 속도를 추정한다(서버 값에 속도가 없다)
        if (e.prev && dtMs > 0) {
          const inst = Math.hypot(s.x - e.prev.x, s.z - e.prev.z) / (dtMs / 1000);
          e.speed += (inst - e.speed) * (1 - Math.exp(-dtMs / SPEED_TAU_MS));
        }
        e.prev ??= { x: 0, z: 0 };
        e.prev.x = s.x;
        e.prev.z = s.z;
        if (s.place) view.setLocomotion(0, s.place.activity);
        else
          view.setLocomotion(
            e.speed,
            s.rest ?? (s.pushing ? 'hold' : exclusiveOf(s.exclusive)),
            onIce(map, s),
          );

        sphere.center.set(at.x, y + 1, at.z);
        const tier = animationTier(
          camPos.distanceTo(sphere.center),
          frustum.intersectsSphere(sphere),
        );
        e.pendingMs += dtMs;
        if (tier === 'full' || (tier === 'reduced' && e.pendingMs >= REDUCED_STEP_MS)) {
          view.update(e.pendingMs);
          e.pendingMs = 0;
        } else if (tier === 'none') e.pendingMs = Math.min(e.pendingMs, 1000);

        p.set(at.x, e.motion.shadowY + 0.01, at.z);
        blobs.setMatrixAt(n++, m.compose(p, q, blobScale));
      }
      blobs.count = n;
      blobs.visible = n > 0;
      blobs.instanceMatrix.needsUpdate = true;
      crowd.update(camPos, frustum);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const id of [...entries.keys()]) remove(id);
      crowd.dispose();
      disposeObject(root);
    },
  };
}
