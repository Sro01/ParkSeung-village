import { DEFAULT_OUTFIT } from '@psv/shared';
import { Group, MathUtils, type PerspectiveCamera } from 'three';
import { meow, purr, setListener } from '@/audio/audio';
import type { ActionStream } from '@/input/actions';
import { UI_ATTR } from '@/input/actions';
import { DOWN_KEYS, isTypingTarget, LEFT_KEYS, RIGHT_KEYS, UP_KEYS } from '@/input/keyboard';
import { createSwipeInput, type SwipeDir } from '@/input/swipe';
import { disposeObject } from '@/render/dispose';
import { createBlobShadow, type Engine } from '@/render/engine';
import {
  createSkyDome,
  horizonColor,
  moodFog,
  moodOf,
  setMood,
  type Mood,
} from '@/render/pipeline';
import { createCatView, type CatView } from '@/render/sandbox/catView';
import { createResidentView, type ResidentView } from '@/render/sandbox/avatars';
import { hudFrame, setHud } from '@/store/hud';
import { useProgressStore } from '@/store/progress';
import type { Minigame } from '../types';
import { createConfetti, type Confetti } from './confetti';
import { createCourse } from './course';
import { createObstacleLayer, type ObstacleLayer } from './obstacles';
import {
  CATCH_GAP,
  SLIDE_CLEAR,
  JUMP_MS,
  MAX_BUGEO,
  MAX_HITS,
  catDisplayOffset,
  createFlee366Rules,
  daysOf,
  jumpArc,
  jumpHeight,
  resultOf,
  slideAmount,
  wailIntervalMs,
  type Flee366Event,
  type Flee366Rules,
  type Flee366State,
} from './rules';
import { SLIDE_SHIFT, SLIDE_YAW, createSlidePose, type SlidePose } from './slidePose';
import { createSparks, type Sparks } from './sparks';
import { createTrack, type Track } from './track';

// 북쪽(-Z)으로 달린다. 해를 오른쪽 뒤에 두어 장애물의 앞면이 밝고 그림자는 왼쪽 앞으로 눕는다
const MOOD: Mood = {
  ...moodOf('parkseung'),
  sun: { dir: [0.5, 0.72, 0.42], color: '#fff0d2', power: 3.5 },
  fog: { near: 40, far: 120 },
};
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
const NEAR_CAPTION_MS = 700;
/** 먹느라 멈춘 씅질이가 뒤로 멀어지는 한도(m). 카메라 뒤라 화면에서는 사라진다 */
const CAT_LEFT_BEHIND = 12;
const HOW_TO = '밀어서 피하기 · 위로 점프 · 아래로 슬라이드';
const CAM_BACK = 8.6;
const CAM_HEIGHT = 4.8;
const CAM_LOOK = { height: 0.9, ahead: 1.2 } as const;
/** 북어를 던지면 카메라가 이 비율만큼 물러나 멈춰 먹는 씅질이를 보여 주고, 다시 달려올 때쯤 돌아온다 */
const EAT_CAM_PULL = 0.45;
const EAT_CAM_RETURN_MS = 800;

export interface Flee366Game extends Minigame {
  readonly state: Readonly<Flee366State>;
  /** 지금까지 버틴 날수 */
  readonly days: number;
}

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
  let sparks: Sparks | null = null;
  let me: ResidentView | null = null;
  let slidePose: SlidePose | null = null;
  let cat: CatView | null = null;
  let runnerBlob: Group | null = null;

  let canvas: HTMLElement | null = null;
  let offAct: (() => void) | null = null;
  let offSwipe: (() => void) | null = null;
  let countdownMs = Number.POSITIVE_INFINITY;
  let started = false;
  let endMs = 0;
  let finished = false;
  let disposed = false;

  // 연출 상태
  let catX = 0;
  /** 화면에서 씅질이가 주민 뒤로 떨어진 거리(m) */
  let catBack = catDisplayOffset(state.gap);
  // 주민이 마지막으로 뛰어오른 자리와 뛴 길이: 뒤따르는 씅질이도 같은 자리에서 뛴다
  let hopFrom = 0;
  let hopLength = 0;
  let hop = 0;
  /** 달릴 때는 앞(-z), 붙잡히면 씅질이 쪽으로 돌아선다 */
  let facing = Math.PI;
  let wailInMs = 0;
  let captionMs = 0;
  let blinkMs = 0;
  let shakeMs = 0;
  let throwMs = 0;
  let camPull = 0;
  let clockSec = 0;
  const throwFrom = { x: 0, y: 0, z: 0 };

  const showCaption = (text: string, ms: number) => {
    setHud({ caption: text });
    captionMs = ms;
  };

  const refreshLabel = () => {
    setHud({
      stats: [`걸림 ${state.hits}/${MAX_HITS}`, `북어 ${state.held}/${MAX_BUGEO}`],
      // 던질 북어가 있을 때만 버튼을 둔다: 빈 버튼이 엄지 자리의 스와이프를 가로막지 않게
      actionLabel: state.held > 0 && endMs <= 0 ? '북어 던지기' : null,
    });
  };

  // 카운트다운 동안과 붙잡힌 뒤에는 조작을 받지 않는다
  const canMove = () => !disposed && started && endMs <= 0;

  const move = (dir: SwipeDir) => {
    if (!canMove()) return;
    if (dir === 'left') rules.moveLane(-1);
    else if (dir === 'right') rules.moveLane(1);
    else if (dir === 'up') rules.jump();
    else rules.slide();
  };

  // 짧은 탭은 화면 왼쪽 절반 = 왼쪽, 오른쪽 절반 = 오른쪽
  const onTap = (clientX: number, rect: DOMRect) =>
    move(clientX < rect.left + rect.width / 2 ? 'left' : 'right');

  // 키 반복은 무시: 누를 때마다 한 번. 프레임보다 짧게 눌러도 놓치지 않게 keydown을 직접 듣는다
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.repeat || isTypingTarget(e.target)) return;
    if (LEFT_KEYS.includes(e.code)) move('left');
    else if (RIGHT_KEYS.includes(e.code)) move('right');
    else if (UP_KEYS.includes(e.code)) move('up');
    else if (DOWN_KEYS.includes(e.code)) move('down');
  };

  const onThrow = () => {
    if (!canMove()) return;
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
      } else if (e === 'nearMiss') {
        sparks?.burst();
        // 자주 뜨는 말이라 다른 안내를 덮지 않는다
        if (captionMs <= 0) showCaption('아슬아슬!', NEAR_CAPTION_MS);
      } else if (e === 'miracle') {
        confetti?.burst();
        showCaption('367일째의 기적!', MIRACLE_CAPTION_MS);
      } else if (e === 'over') {
        endMs = END_HOLD_MS;
        captionMs = 0;
        blinkMs = 0;
        setHud({ caption: `이장님께 붙잡혔다… ${daysOf(state)}일째` });
        refreshLabel();
        me?.setLocomotion(0);
        if (me) me.root.visible = true;
        cat?.setState('rub');
      }
    }
  };

  const syncScene = (dtMs: number) => {
    if (!me || !cat || !track || !layer || !camera || !runnerBlob || !sparks) return;
    const dt = dtMs / 1000;
    clockSec += dt;
    const z = -state.distance;

    const caught = state.over !== null;
    // 뛰거나 눕던 중에 붙잡혀도 땅에 바로 선다
    hop = caught ? hop * Math.exp(-dtMs / 60) : jumpHeight(state);
    // 현수막을 지날 수 있는 동안(SLIDE_CLEAR 이상)은 늘 끝까지 누운 자세다
    const lie = caught ? 0 : Math.min(1, slideAmount(state) / SLIDE_CLEAR);
    if (state.air === 'jump') {
      hopFrom = state.distance - (state.speed * state.airMs) / 1000;
      hopLength = (state.speed * JUMP_MS) / 1000;
    }
    if (caught) facing *= Math.exp(-dtMs / 120);
    me.root.rotation.y = facing + lie * SLIDE_YAW;
    runnerBlob.position.set(state.x, 0, z);
    me.setLocomotion(endMs > 0 || lie > 0 || !started ? 0 : state.speed);
    slidePose?.release();
    me.update(dtMs);
    const drop = slidePose?.apply(lie) ?? 0;
    me.root.position.set(state.x + lie * SLIDE_SHIFT.x, hop - drop, z + lie * SLIDE_SHIFT.z);
    if (blinkMs > 0) {
      blinkMs = Math.max(0, blinkMs - dtMs);
      me.root.visible = blinkMs === 0 || Math.floor(blinkMs / 70) % 2 === 0;
    }

    // 북어가 씅질이 앞에 떨어지는 순간부터 멈춰 먹는다
    const eating = state.eatMs > 0 && throwMs <= 0 && !caught;
    if (eating) {
      // 먹는 씅질이는 그 자리에 멈춰 있고 주민만 멀어진다
      catBack = Math.min(CAT_LEFT_BEHIND, catBack + state.speed * dt);
    } else {
      // 붙잡힌 뒤에는 씅질이가 바로 뒤까지, 다 먹은 뒤에는 카메라 뒤에서 달려온다
      const target = catDisplayOffset(caught ? CATCH_GAP : state.gap);
      const tau = caught ? 160 : catBack > target + 1 ? 350 : 90;
      catBack += (target - catBack) * (1 - Math.exp(-dtMs / tau));
      catX += (state.x - catX) * (1 - Math.exp(-dtMs / 220));
    }
    const catZ = z + catBack;
    const catHop =
      eating || caught || hopLength === 0
        ? 0
        : jumpArc((state.distance - catBack - hopFrom) / hopLength);
    cat.setPose({ x: catX, z: catZ }, catHop, Math.PI);
    if (!state.over) {
      if (!started) cat.setState('chase', { speed: 0 });
      else if (eating) cat.setState('eat');
      else cat.setState('chase', { speed: CAT_WAIL_SPEED });
    }
    cat.update(dtMs);

    track.update(state.distance);
    layer.update(state.distance, clockSec);
    confetti?.update(dtMs, state.x, z);
    sparks.update(dtMs, state.x, hop, z);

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
    } else if (eating) {
      // 다 먹을 때까지 씅질이 입 앞에 놓여 있다
      layer.thrown.position.set(catX, 0.08, catZ - 0.8);
      layer.thrown.rotation.set(0, Math.PI / 2, 0);
    } else layer.thrown.visible = false;
    layer.bubble.visible = eating;
    if (eating) {
      layer.bubble.position.set(catX, 1.55 + Math.sin(clockSec * 9) * 0.05, catZ);
    }

    const shake = shakeMs > 0 ? Math.sin(shakeMs * 0.09) * 0.12 * (shakeMs / SHAKE_MS) : 0;
    shakeMs = Math.max(0, shakeMs - dtMs);
    const pullTo = state.eatMs > EAT_CAM_RETURN_MS && !caught ? EAT_CAM_PULL : 0;
    camPull += (pullTo - camPull) * (1 - Math.exp(-dtMs / 260));
    camera.position.set(
      state.x * 0.5 + shake,
      CAM_LOOK.height + (CAM_HEIGHT - CAM_LOOK.height) * (1 + camPull) + shake,
      z - CAM_LOOK.ahead + (CAM_BACK + CAM_LOOK.ahead) * (1 + camPull),
    );
    camera.lookAt(state.x * 0.5, CAM_LOOK.height, z - CAM_LOOK.ahead);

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
      slidePose = createSlidePose(resident.root);
      cat = cat3d;

      const group = new Group();
      group.name = 'Flee366';
      track = createTrack();
      layer = createObstacleLayer(rules.course);
      confetti = createConfetti();
      sparks = createSparks();
      runnerBlob = new Group();
      runnerBlob.add(createBlobShadow(0.4));
      group.add(
        createSkyDome(),
        track.root,
        layer.root,
        runnerBlob,
        me.root,
        cat.root,
        confetti.points,
        sparks.points,
      );
      e.scene.add(group);
      e.scene.background = horizonColor(MOOD);
      e.scene.fog = moodFog(MOOD);
      setMood(e.scene, MOOD);
      root = group;

      camera = e.camera;
      camera.fov = 56;
      camera.updateProjectionMatrix();

      catX = 0;
      catBack = catDisplayOffset(state.gap);
      cat.setState('chase', { speed: 0 });
      me.setLocomotion(0);
      syncScene(0);
    },

    start(input: ActionStream) {
      if (disposed) return;
      canvas = engine?.renderer.domElement ?? null;
      // 캔버스 탭은 이 게임이 직접 읽는다. 조이스틱·카메라 드래그가 끼어들지 않게 UI 표시를 붙인다
      canvas?.setAttribute(UI_ATTR, '');
      if (canvas) offSwipe = createSwipeInput(canvas, { swipe: move, tap: onTap });
      window.addEventListener('keydown', onKeyDown);
      offAct = input.on('act', onThrow);
      countdownMs = COUNTDOWN_MS;
      wailInMs = 400;
      setHud({
        countdown: 3,
        caption: HOW_TO,
        meterLabel: '씅질이와의 거리',
        showTimer: false,
        scoreUnit: '일째',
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
      offSwipe?.();
      offSwipe = null;
      canvas?.removeAttribute(UI_ATTR);
      canvas = null;
      me?.dispose();
      cat?.dispose();
      track?.dispose();
      layer?.dispose();
      confetti?.dispose();
      sparks?.dispose();
      if (root) disposeObject(root);
      slidePose = null;
      me = cat = track = layer = confetti = sparks = root = runnerBlob = camera = null;
      if (engine) {
        engine.scene.background = null;
        engine.scene.fog = null;
      }
      engine = null;
    },
  };
}
