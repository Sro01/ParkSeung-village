import { DEFAULT_OUTFIT } from '@psv/shared';
import { Color, Fog, Group, MathUtils, type PerspectiveCamera } from 'three';
import { meow, purr, setListener } from '@/audio/audio';
import type { ActionStream } from '@/input/actions';
import { UI_ATTR } from '@/input/actions';
import { disposeObject } from '@/render/dispose';
import { createBlobShadow, createDefaultLights, type Engine } from '@/render/engine';
import { createCatView, type CatView } from '@/render/sandbox/catView';
import { createResidentView, type ResidentView } from '@/render/sandbox/avatars';
import { hudFrame, setHud } from '@/store/hud';
import { useProgressStore } from '@/store/progress';
import type { Minigame } from '../types';
import { createConfetti, type Confetti } from './confetti';
import { createObstacleLayer, type ObstacleLayer } from './obstacles';
import {
  CATCH_GAP,
  MAX_BUGEO,
  MAX_HITS,
  catDisplayOffset,
  createCourse,
  createFlee366Rules,
  daysOf,
  resultOf,
  wailIntervalMs,
  type Flee366Event,
  type Flee366Rules,
  type Flee366State,
} from './rules';
import { createTrack, type Track } from './track';

const SKY = '#9fdcff';
const COUNTDOWN_MS = 3000;
const GO_SHOW_MS = 600;
/** 붙잡힌 장면을 보여 주는 시간 */
const END_HOLD_MS = 2200;
const CAPTION_MS = 1100;
const MIRACLE_CAPTION_MS = 4200;
const THROW_FLIGHT_MS = 380;
const BLINK_MS = 700;
const SHAKE_MS = 320;
/** 날아오르는 북어가 곡선을 그리는 높이 */
const THROW_ARC = 1.1;
/** 씅질이가 달릴 때 쓰는 속도 값: 이 값이면 울며 쫓는 클립(wailFollow)이 나온다 */
const CAT_WAIL_SPEED = 2.9;
const EAT_PURR_MS = 1500;
/** 씅질이를 화면에서 알아보기 쉽게 키운다(원본은 몸길이 0.7m) */
const CAT_SCALE = 1.4;
const CAM_BACK = 8.6;
const CAM_HEIGHT = 4.8;

export interface Flee366Game extends Minigame {
  readonly state: Readonly<Flee366State>;
  /** 지금까지 버틴 날수 */
  readonly days: number;
}

const isTypingTarget = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** 코스 시드는 판마다 다르게(테스트는 고정 시드를 넘긴다) */
export function createFlee366(seed: number = (Math.random() * 2 ** 32) >>> 0): Flee366Game {
  const rules: Flee366Rules = createFlee366Rules(createCourse(seed));
  const state = rules.state;

  let engine: Engine | null = null;
  let camera: PerspectiveCamera | null = null;
  let root: Group | null = null;
  let track: Track | null = null;
  let layer: ObstacleLayer | null = null;
  let confetti: Confetti | null = null;
  let me: ResidentView | null = null;
  let cat: CatView | null = null;
  let runnerBlob: Group | null = null;

  let canvas: HTMLElement | null = null;
  let offAct: (() => void) | null = null;
  let countdownMs = Number.POSITIVE_INFINITY;
  let started = false;
  let endMs = 0;
  let finished = false;
  let disposed = false;

  // 연출 상태
  let catX = 0;
  let shownGap = state.gap;
  let wailInMs = 0;
  let captionMs = 0;
  let blinkMs = 0;
  let shakeMs = 0;
  let throwMs = 0;
  let clockSec = 0;
  let lastLabel = '';
  const throwFrom = { x: 0, y: 0, z: 0 };

  const showCaption = (text: string, ms: number) => {
    setHud({ caption: text });
    captionMs = ms;
  };

  const refreshLabel = () => {
    const label = `걸림 ${state.hits}/${MAX_HITS} · 북어 ${state.held}/${MAX_BUGEO}`;
    if (label === lastLabel) return;
    lastLabel = label;
    setHud({ meterLabel: label });
  };

  const moveLane = (dir: -1 | 1) => {
    if (disposed || endMs > 0) return;
    rules.moveLane(dir);
  };

  // 화면 왼쪽 절반 탭 = 왼쪽, 오른쪽 절반 탭 = 오른쪽. 손가락 하나로 충분하다
  const onPointerDown = (e: PointerEvent) => {
    const rect = canvas?.getBoundingClientRect();
    if (!rect) return;
    moveLane(e.clientX < rect.left + rect.width / 2 ? -1 : 1);
  };

  // 키 반복은 무시: 누를 때마다 한 칸. 프레임보다 짧게 눌러도 놓치지 않게 keydown을 직접 듣는다
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.repeat || isTypingTarget(e.target)) return;
    if (e.code === 'KeyA' || e.code === 'ArrowLeft') moveLane(-1);
    else if (e.code === 'KeyD' || e.code === 'ArrowRight') moveLane(1);
  };

  const onThrow = () => {
    if (disposed || !started || endMs > 0) return;
    if (state.held <= 0) {
      showCaption('북어가 없어요', CAPTION_MS);
      return;
    }
    if (!rules.throwBugeo()) return;
    if (me && layer) {
      throwFrom.x = state.x;
      throwFrom.y = 1.2;
      throwFrom.z = -state.distance;
      throwMs = THROW_FLIGHT_MS;
      layer.thrown.visible = true;
    }
    purr(EAT_PURR_MS);
    showCaption('이장님이 북어 먹는 중~', CAPTION_MS * 1.6);
    refreshLabel();
  };

  const handleEvents = (events: readonly Flee366Event[]) => {
    for (const e of events) {
      if (e === 'hit') {
        me?.play('bitten', { durationMs: 650 });
        blinkMs = BLINK_MS;
        shakeMs = SHAKE_MS;
        showCaption(`쿵! ${state.hits}/${MAX_HITS}`, CAPTION_MS);
        refreshLabel();
      } else if (e === 'pickup') {
        showCaption('북어 획득!', CAPTION_MS * 0.8);
        refreshLabel();
      } else if (e === 'miracle') {
        confetti?.burst();
        showCaption('367일째의 기적!', MIRACLE_CAPTION_MS);
      } else if (e === 'over') {
        endMs = END_HOLD_MS;
        captionMs = 0;
        blinkMs = 0;
        setHud({ caption: `이장님께 붙잡혔다… ${daysOf(state)}일째`, actionLabel: null });
        refreshLabel();
        me?.setLocomotion(0);
        me?.root.position.set(state.x, 0, -state.distance);
        if (me) me.root.visible = true;
        cat?.setState('rub');
      }
    }
  };

  const syncScene = (dtMs: number) => {
    if (!me || !cat || !track || !layer || !camera || !runnerBlob) return;
    const dt = dtMs / 1000;
    clockSec += dt;
    const z = -state.distance;

    me.root.position.set(state.x, 0, z);
    runnerBlob.position.set(state.x, 0, z);
    me.setLocomotion(endMs > 0 ? 0 : started ? state.speed : 0);
    me.update(dtMs);
    if (blinkMs > 0) {
      blinkMs = Math.max(0, blinkMs - dtMs);
      me.root.visible = blinkMs === 0 || Math.floor(blinkMs / 70) % 2 === 0;
    }

    // 붙잡힌 뒤에는 씅질이가 바로 뒤까지 달려온다
    const targetGap = state.over ? CATCH_GAP : state.gap;
    shownGap += (targetGap - shownGap) * (1 - Math.exp(-dtMs / (state.over ? 160 : 90)));
    catX += (state.x - catX) * (1 - Math.exp(-dtMs / 220));
    const catZ = z + catDisplayOffset(shownGap);
    cat.setPose({ x: catX / CAT_SCALE, z: catZ / CAT_SCALE }, 0, Math.PI);
    if (!state.over) {
      if (!started) cat.setState('chase', { speed: 0 });
      else if (state.eatMs > 0) cat.setState('eat');
      else cat.setState('chase', { speed: CAT_WAIL_SPEED });
    }
    cat.update(dtMs);

    track.update(state.distance);
    layer.update(state.distance, clockSec);
    confetti?.update(dtMs, state.x, z);

    if (throwMs > 0) {
      throwMs = Math.max(0, throwMs - dtMs);
      const k = 1 - throwMs / THROW_FLIGHT_MS;
      const t = layer.thrown;
      t.position.set(
        MathUtils.lerp(throwFrom.x, catX, k),
        MathUtils.lerp(throwFrom.y, 0.35, k) + Math.sin(Math.PI * k) * THROW_ARC,
        MathUtils.lerp(throwFrom.z, catZ, k),
      );
      t.rotation.set(clockSec * 12, 0, 0);
      if (throwMs === 0) t.visible = false;
    }

    const shake = shakeMs > 0 ? Math.sin(shakeMs * 0.09) * 0.12 * (shakeMs / SHAKE_MS) : 0;
    shakeMs = Math.max(0, shakeMs - dtMs);
    camera.position.set(state.x * 0.5 + shake, CAM_HEIGHT + shake, z + CAM_BACK);
    camera.lookAt(state.x * 0.5, 0.9, z - 1.2);

    setListener({ x: state.x, z });
  };

  const tickHud = () => {
    hudFrame.score(String(daysOf(state)));
    hudFrame.meter(MathUtils.clamp(1 - (state.gap - CATCH_GAP) / 14, 0, 1));
  };

  return {
    id: 'flee366',
    get state() {
      return state;
    },
    get days() {
      return daysOf(state);
    },
    get finished() {
      return finished;
    },

    async load(e) {
      engine = e;
      const progress = useProgressStore.getState().progress;
      const [resident, cat3d] = await Promise.all([
        createResidentView(progress?.gender ?? 'female', progress?.outfit ?? DEFAULT_OUTFIT),
        createCatView(),
      ]);
      if (disposed) {
        resident.dispose();
        cat3d.dispose();
        return;
      }
      me = resident;
      cat = cat3d;
      cat.root.scale.setScalar(CAT_SCALE);

      const group = new Group();
      group.name = 'Flee366';
      track = createTrack();
      layer = createObstacleLayer(rules.course);
      confetti = createConfetti();
      runnerBlob = new Group();
      runnerBlob.add(createBlobShadow(0.4));
      group.add(
        createDefaultLights(),
        track.root,
        layer.root,
        runnerBlob,
        me.root,
        cat.root,
        confetti.points,
      );
      e.scene.add(group);
      e.scene.background = new Color(SKY);
      e.scene.fog = new Fog(SKY, 40, 120);
      root = group;

      camera = e.camera;
      camera.fov = 56;
      camera.updateProjectionMatrix();

      catX = 0;
      shownGap = state.gap;
      cat.setState('chase', { speed: 0 });
      me.setLocomotion(0);
      syncScene(0);
    },

    start(input: ActionStream) {
      if (disposed) return;
      canvas = engine?.renderer.domElement ?? null;
      // 캔버스 탭은 이 게임이 직접 읽는다. 조이스틱·카메라 드래그가 끼어들지 않게 UI 표시를 붙인다
      canvas?.setAttribute(UI_ATTR, '');
      canvas?.addEventListener('pointerdown', onPointerDown);
      window.addEventListener('keydown', onKeyDown);
      offAct = input.on('act', onThrow);
      countdownMs = COUNTDOWN_MS;
      wailInMs = 400;
      lastLabel = '';
      setHud({
        countdown: 3,
        caption: '좌우로 피하고 북어를 던져요',
        showTimer: false,
        scoreUnit: '일째',
        actionLabel: '북어 던지기',
      });
      refreshLabel();
      hudFrame.score('0');
      hudFrame.meter(0);
    },

    update(dtMs) {
      if (disposed || finished) return;

      if (endMs > 0) {
        endMs -= dtMs;
        syncScene(dtMs);
        tickHud();
        if (endMs <= 0) finished = true;
        return;
      }

      if (!started) {
        countdownMs -= dtMs;
        if (countdownMs > 0) {
          setHud({ countdown: Math.ceil(countdownMs / 1000) });
        } else {
          started = true;
          setHud({ countdown: 0, caption: null });
        }
        syncScene(dtMs);
        return;
      }

      const events = rules.step(dtMs);
      handleEvents(events);
      if (state.elapsedMs > GO_SHOW_MS) setHud({ countdown: null });

      if (captionMs > 0 && endMs <= 0) {
        captionMs -= dtMs;
        if (captionMs <= 0) setHud({ caption: null });
      }
      if (!state.over && state.eatMs === 0) {
        wailInMs -= dtMs;
        if (wailInMs <= 0) {
          wailInMs = wailIntervalMs(state.gap);
          meow('wail', { x: catX, z: -state.distance + state.gap });
        }
      }

      syncScene(dtMs);
      tickHud();
    },

    result() {
      return resultOf(state);
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      offAct?.();
      offAct = null;
      window.removeEventListener('keydown', onKeyDown);
      if (canvas) {
        canvas.removeEventListener('pointerdown', onPointerDown);
        canvas.removeAttribute(UI_ATTR);
      }
      canvas = null;
      me?.dispose();
      cat?.dispose();
      track?.dispose();
      layer?.dispose();
      confetti?.dispose();
      if (root) disposeObject(root);
      me = cat = track = layer = confetti = root = runnerBlob = camera = null;
      if (engine) {
        engine.scene.background = null;
        engine.scene.fog = null;
      }
      engine = null;
    },
  };
}
