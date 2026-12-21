import { applyAffinity, dayKey, findHideSpot } from '@psv/game-core';
import { DEFAULT_OUTFIT, MAPS, PLAYER_WALK_SPEED, type Vec2 } from '@psv/shared';
import {
  AnimationMixer,
  Group,
  LoopRepeat,
  type PerspectiveCamera,
  type AnimationAction,
  type Object3D,
} from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { meow, setListener } from '@/audio/audio';
import type { ActionStream } from '@/input/actions';
import { loadGltf } from '@/render/assets';
import { disposeObject } from '@/render/dispose';
import { createBlobShadow, createDefaultLights, type Engine } from '@/render/engine';
import { cameraRelativeMove, createFollowCamera, type FollowCamera } from '@/render/followCamera';
import { createResidentView, type ResidentView } from '@/render/sandbox/avatars';
import { CAT_URL, CAT_VIEW_SCALE } from '@/render/sandbox/catView';
import { buildMap, type MapView } from '@/render/sandbox/mapBuilder';
import {
  createCameraOccluder,
  stepPlayer,
  type CameraOccluder,
} from '@/render/sandbox/sandboxRules';
import { hudFrame, setHud } from '@/store/hud';
import { useProgressStore } from '@/store/progress';
import type { Minigame } from '../types';
import {
  FIND_START,
  FIND_TIME_LIMIT_MS,
  HINT_TIER_METER,
  HINT_TIER_TEXT,
  createFindRules,
  hideSpotName,
  type FindEvent,
  type FindPhase,
  type FindRules,
} from './rules';

const map = MAPS.parkseung;
const CAMERA_DISTANCE = 6.5;
const CAMERA_HEIGHT = 1.3;
const CAMERA_PITCH = 0.32;
const CAMERA_RETURN_TAU_MS = 350;
const TURN_TAU_MS = 70;
const SPEED_TAU_MS = 120;
const GO_SHOW_MS = 600;
const HINT_CAPTION_MS = 2800;
/** 찾은 장면을 보여 주는 시간 */
const FOUND_HOLD_MS = 2200;

export interface FindSeungjilGame extends Minigame {
  readonly phase: FindPhase;
  /** 오늘 씅질이가 숨은 자리 */
  readonly hideSpot: Readonly<Vec2>;
  readonly position: Readonly<Vec2>;
}

export interface FindSeungjilOptions {
  /** 오늘 날짜를 정하는 시각(테스트는 고정) */
  nowMs?: number;
  /** 시작 위치(테스트가 숨는 곳 근처에서 시작하려고 쓴다) */
  startAt?: Vec2;
  rand?: () => number;
}

export function createFindSeungjil(opts: FindSeungjilOptions = {}): FindSeungjilGame {
  const hide = findHideSpot(dayKey(opts.nowMs ?? Date.now()), map);
  const rules: FindRules = createFindRules(hide, opts.rand ?? Math.random);
  const state = rules.state;
  const label = hideSpotName(map, hide);

  const pos = { ...(opts.startAt ?? FIND_START) };
  const next = { x: 0, z: 0 };
  const focus = { x: 0, y: 0, z: 0 };
  const eye = { x: 0, y: 0, z: 0 };
  const back = { x: 0, y: 0, z: 0 };

  let engine: Engine | null = null;
  let input: ActionStream | null = null;
  let root: Group | null = null;
  let mapView: MapView | null = null;
  let me: ResidentView | null = null;
  let cat: Object3D | null = null;
  let mixer: AnimationMixer | null = null;
  const actions = new Map<string, AnimationAction>();
  let current: AnimationAction | null = null;
  let rig: FollowCamera | null = null;
  let occluder: CameraOccluder | null = null;
  let lights: Object3D | null = null;
  let camera: PerspectiveCamera | null = null;
  let offAct: (() => void) | null = null;

  let ry = Math.PI / 2;
  let speed = 0;
  let cameraDistance = CAMERA_DISTANCE;
  let goShownMs = 0;
  let captionMs = 0;
  let foundHoldMs = 0;
  let finished = false;
  let disposed = false;

  const showCaption = (text: string | null, ms = 0) => {
    setHud({ caption: text });
    captionMs = ms;
  };

  const playCat = (clip: string) => {
    const a = actions.get(clip);
    if (!a || a === current) return;
    a.reset().setLoop(LoopRepeat, Infinity).play();
    if (current) current.crossFadeTo(a, 0.25, false);
    current = a;
  };

  const faceCat = (toward: Vec2) => {
    if (cat) cat.rotation.y = Math.atan2(toward.x - hide.x, toward.z - hide.z);
  };

  const onFound = () => {
    // 하루에 한 번만 오르는 것과 단계 상승 북어 보너스는 applyAffinity가 처리한다
    useProgressStore.getState().update((p) => applyAffinity(p, 'findSuccess', Date.now()).progress);
    faceCat(pos);
    playCat('meow');
    meow('small', hide);
    meow('welcome', hide);
    foundHoldMs = FOUND_HOLD_MS;
    setHud({ actionLabel: null });
    const { score } = rules.result();
    hudFrame.score(score.toFixed(2));
    showCaption(`찾았다! ${score.toFixed(2)}초`);
  };

  const onAct = () => {
    if (disposed || !rules.find(pos)) return;
    onFound();
  };

  const handleEvents = (events: readonly FindEvent[]) => {
    for (const e of events) {
      if (e.type === 'go') {
        goShownMs = GO_SHOW_MS;
        setHud({ countdown: 0, caption: null });
      } else if (e.type === 'hint') {
        meow('small', hide);
        showCaption(`애옹… ${HINT_TIER_TEXT[e.tier]}`, HINT_CAPTION_MS);
        setHud({ meterLabel: `기척 · ${HINT_TIER_TEXT[e.tier].replace('!', '')}` });
        hudFrame.meter(HINT_TIER_METER[e.tier]);
      } else {
        setHud({ actionLabel: null, meterLabel: null });
        showCaption(`오늘은 못 찾았어요. 씅질이는 ${label} 근처에 있었어요`);
        meow('small', hide);
      }
    }
  };

  const moveMe = (dtMs: number, dir: Vec2) => {
    stepPlayer(map, pos, dir, PLAYER_WALK_SPEED, dtMs, next);
    const moved = Math.hypot(next.x - pos.x, next.z - pos.z);
    if (moved > 1e-4) {
      const target = Math.atan2(dir.x, dir.z);
      const diff = Math.atan2(Math.sin(target - ry), Math.cos(target - ry));
      ry += diff * (1 - Math.exp(-dtMs / TURN_TAU_MS));
    }
    if (dtMs > 0) speed += (moved / (dtMs / 1000) - speed) * (1 - Math.exp(-dtMs / SPEED_TAU_MS));
    pos.x = next.x;
    pos.z = next.z;
  };

  const syncScene = (dtMs: number) => {
    if (!me || !rig || !occluder || !camera || !input || !lights) return;
    const delta = input.cameraDelta;
    if (state.phase === 'playing' || state.phase === 'countdown') {
      // 카운트다운 중에는 제자리: 걸어 두면 시작 전에 시간을 번다
      const dir =
        state.phase === 'playing' ? cameraRelativeMove(input.move, rig.yaw) : { x: 0, z: 0 };
      moveMe(dtMs, dir);
    } else speed = 0;

    me.setLocomotion(speed);
    me.root.position.set(pos.x, 0, pos.z);
    me.root.rotation.y = ry;
    me.update(dtMs);
    mixer?.update(dtMs / 1000);
    setListener(pos);

    // 시간이 다하면 카메라가 숨은 곳으로 가서 씅질이를 보여 준다
    const target = state.phase === 'timeout' ? hide : pos;
    focus.x = target.x;
    focus.y = 0;
    focus.z = target.z;
    // 집·나무·아치 가로대가 나와 카메라 사이에 오면 카메라를 그 앞으로 당긴다
    const flat = Math.cos(rig.pitch);
    back.x = Math.sin(rig.yaw) * flat;
    back.y = Math.sin(rig.pitch);
    back.z = Math.cos(rig.yaw) * flat;
    eye.x = target.x;
    eye.y = CAMERA_HEIGHT;
    eye.z = target.z;
    const clear = occluder.clearDistance(eye, back, CAMERA_DISTANCE);
    cameraDistance =
      clear < cameraDistance
        ? clear
        : cameraDistance + (clear - cameraDistance) * (1 - Math.exp(-dtMs / CAMERA_RETURN_TAU_MS));
    rig.distance = cameraDistance;
    rig.update(focus, dtMs, delta);
    lights.rotation.y = rig.yaw;
    mapView?.update(dtMs);
  };

  const tickHud = () => {
    hudFrame.score((state.elapsedMs / 1000).toFixed(1));
    hudFrame.timer(String(Math.ceil((FIND_TIME_LIMIT_MS - state.elapsedMs) / 1000)));
    if (state.phase === 'playing') {
      setHud({ actionLabel: rules.canFind(pos) ? '찾았다!' : null });
    }
  };

  return {
    id: 'findSeungjil',
    get phase() {
      return state.phase;
    },
    get hideSpot() {
      return hide;
    },
    get position() {
      return pos;
    },
    get finished() {
      return finished;
    },

    async load(e) {
      engine = e;
      const progress = useProgressStore.getState().progress;
      const [view, resident, gltf] = await Promise.all([
        buildMap(e, map),
        createResidentView(progress?.gender ?? 'female', progress?.outfit ?? DEFAULT_OUTFIT),
        loadGltf(CAT_URL),
      ]);
      if (disposed) {
        view.dispose();
        resident.dispose();
        return;
      }
      mapView = view;
      me = resident;
      me.root.add(createBlobShadow(0.4));

      // 숨은 씅질이: 모델은 앱 내내 캐시에 두고 복제본만 쓴다
      const body = cloneSkinned(gltf.scene);
      body.name = 'HiddenSeungjil';
      body.scale.setScalar(CAT_VIEW_SCALE);
      body.position.set(hide.x, 0, hide.z);
      // 길(z=20)을 향해 웅크린다
      body.rotation.y = hide.z < 20 ? 0 : Math.PI;
      cat = body;
      const blob = createBlobShadow(0.3 * CAT_VIEW_SCALE);
      blob.position.set(hide.x, 0.01, hide.z);
      mixer = new AnimationMixer(body);
      for (const clip of gltf.animations) actions.set(clip.name, mixer.clipAction(clip));
      playCat('hide');

      lights = createDefaultLights();
      const group = new Group();
      group.name = 'FindSeungjil';
      group.add(lights, view.root, me.root, body, blob);
      e.scene.add(group);
      e.scene.background = view.background;
      e.scene.fog = view.fog;
      root = group;

      camera = e.camera;
      rig = createFollowCamera(camera, {
        distance: CAMERA_DISTANCE,
        height: CAMERA_HEIGHT,
        pitch: CAMERA_PITCH,
        yaw: -Math.PI / 2,
      });
      occluder = createCameraOccluder(map);
      rig.snap({ x: pos.x, y: 0, z: pos.z });
      me.setLocomotion(0);
      me.root.position.set(pos.x, 0, pos.z);
      me.root.rotation.y = ry;
    },

    start(stream) {
      if (disposed) return;
      input = stream;
      offAct = stream.on('act', onAct);
      setHud({
        countdown: 3,
        caption: '숨은 씅질이를 찾아요',
        showTimer: true,
        scoreUnit: '초',
        actionLabel: null,
        meterLabel: null,
      });
      hudFrame.score('0.0');
      hudFrame.timer(String(FIND_TIME_LIMIT_MS / 1000));
      hudFrame.meter(0);
      syncScene(0);
    },

    update(dtMs) {
      if (disposed || finished) return;

      if (state.phase === 'found') {
        foundHoldMs -= dtMs;
        syncScene(dtMs);
        if (foundHoldMs <= 0) finished = true;
        return;
      }

      const events = rules.step(dtMs, pos);
      handleEvents(events);
      if (state.phase === 'countdown') setHud({ countdown: Math.ceil(state.countdownMs / 1000) });
      if (goShownMs > 0) {
        goShownMs -= dtMs;
        if (goShownMs <= 0) setHud({ countdown: null });
      }
      if (captionMs > 0) {
        captionMs -= dtMs;
        if (captionMs <= 0) showCaption(null);
      }
      syncScene(dtMs);
      tickHud();
    },

    result() {
      return rules.result();
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      offAct?.();
      offAct = null;
      mixer?.stopAllAction();
      me?.dispose();
      mapView?.dispose();
      if (root) disposeObject(root);
      mixer = null;
      actions.clear();
      current = null;
      me = mapView = root = cat = rig = occluder = lights = camera = input = null;
      if (engine) {
        engine.scene.background = null;
        engine.scene.fog = null;
      }
      engine = null;
    },
  };
}
