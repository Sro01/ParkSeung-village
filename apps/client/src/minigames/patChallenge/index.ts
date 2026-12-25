import { PAT_CHALLENGE_MS } from '@psv/shared';
import { patChallengeScore } from '@psv/game-core';
import {
  AnimationMixer,
  BoxGeometry,
  CircleGeometry,
  Color,
  DoubleSide,
  Group,
  LoopRepeat,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Shape,
  ShapeGeometry,
  Vector3,
  type AnimationAction,
  type Object3D,
} from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { purr } from '@/audio/audio';
import type { ActionStream } from '@/input/actions';
import { UI_ATTR } from '@/input/actions';
import { loadGltf } from '@/render/assets';
import { disposeObject } from '@/render/dispose';
import { createBlobShadow, type Engine } from '@/render/engine';
import { CAT_URL, paintCat } from '@/render/sandbox/catView';
import { hudFrame, setHud } from '@/store/hud';
import type { Minigame } from '../types';
import {
  PAT_COUNTDOWN_MS,
  PAT_END_HOLD_MS,
  PAT_REACTION_CAPTION,
  reactionFor,
  satisfactionFor,
  type PatReaction,
} from './rules';

const REACTION_CLIP: Readonly<Record<PatReaction, string>> = {
  calm: 'idle',
  purr: 'purr',
  tailUp: 'patReact',
  melt: 'bellyUp',
};
const REACTION_PURR_MS: Readonly<Record<PatReaction, number>> = {
  calm: 0,
  purr: 2000,
  tailUp: 1600,
  melt: 3000,
};
const SLAP_DOWN_MS = 60;
const SLAP_UP_MS = 160;
const HEART_COUNT = 6;
const HEART_LIFE_MS = 1400;

export interface PatChallengeGame extends Minigame {
  /** 지금까지 10초 창 안에서 센 탭 수 */
  readonly taps: number;
  readonly reaction: PatReaction;
}

function heartGeometry(): ShapeGeometry {
  const s = new Shape();
  s.moveTo(0, -0.5);
  s.bezierCurveTo(-0.15, -0.3, -0.5, -0.1, -0.5, 0.15);
  s.bezierCurveTo(-0.5, 0.42, -0.2, 0.55, 0, 0.3);
  s.bezierCurveTo(0.2, 0.55, 0.5, 0.42, 0.5, 0.15);
  s.bezierCurveTo(0.5, -0.1, 0.15, -0.3, 0, -0.5);
  return new ShapeGeometry(s, 6);
}

function buildHand(): Group {
  const skin = new MeshLambertMaterial({ color: '#f4c7a1' });
  const hand = new Group();
  hand.name = 'PatHand';
  const palm = new Mesh(new BoxGeometry(0.2, 0.05, 0.22), skin);
  const thumb = new Mesh(new BoxGeometry(0.05, 0.04, 0.09), skin);
  thumb.position.set(-0.12, 0, 0.02);
  thumb.rotation.y = 0.5;
  hand.add(palm, thumb);
  return hand;
}

export function createPatChallenge(): PatChallengeGame {
  let engine: Engine | null = null;
  let root: Group | null = null;
  let cat: Object3D | null = null;
  let hand: Group | null = null;
  let hearts: Mesh[] = [];
  let mixer: AnimationMixer | null = null;
  const actions = new Map<string, AnimationAction>();
  let currentAction: AnimationAction | null = null;

  let canvas: HTMLElement | null = null;
  let offAct: (() => void) | null = null;
  let playStart = Number.POSITIVE_INFINITY;
  // 엔진이 멈췄던 시간(앱 전환, 세로 안내)을 뺀 시계. 느린 기기에서도 10초가 늘어지지 않게 프레임 시간을 더하지 않는다
  let pausedMs = 0;
  let lastFrameMs = 0;
  const clock = () => performance.now() - pausedMs;
  const tapTimes: number[] = [];
  let taps = 0;
  let reaction: PatReaction = 'calm';
  let finished = false;
  let disposed = false;

  // 연출 상태
  const handRest = new Vector3(0, 0.62, 0.55);
  const handHit = new Vector3(0, 0.4, 0.26);
  let sinceSlap = Number.POSITIVE_INFINITY;
  let slapSide = 1;
  let squish = 0;
  let melt = 0;
  let heartClock = 0;

  const play = (clip: string, fade: number) => {
    const next = actions.get(clip);
    if (!next || next === currentAction) return;
    next.reset().setLoop(LoopRepeat, Infinity).play();
    if (currentAction) currentAction.crossFadeTo(next, fade, false);
    currentAction = next;
  };

  const setReaction = (next: PatReaction) => {
    if (next === reaction) return;
    reaction = next;
    play(REACTION_CLIP[next], next === 'melt' ? 0.4 : 0.2);
    if (REACTION_PURR_MS[next] > 0) purr(REACTION_PURR_MS[next]);
    setHud({ caption: PAT_REACTION_CAPTION[next] });
  };

  const onTap = () => {
    if (disposed) return;
    const t = clock();
    if (t < playStart || t >= playStart + PAT_CHALLENGE_MS) return;
    tapTimes.push(t);
    taps = patChallengeScore(tapTimes, playStart);
    hudFrame.score(String(taps));
    hudFrame.meter(satisfactionFor(taps));
    sinceSlap = 0;
    slapSide = -slapSide;
    squish = 1;
    setReaction(reactionFor(taps));
  };

  // 손가락마다 pointerdown이 따로 오므로 두 손가락 동시 탭은 2회가 된다
  const onPointerDown = () => onTap();

  const animate = (dtMs: number) => {
    const dt = dtMs / 1000;
    mixer?.update(dt);

    if (hand) {
      sinceSlap += dtMs;
      const down = Math.min(1, sinceSlap / SLAP_DOWN_MS);
      const up = Math.min(1, Math.max(0, (sinceSlap - SLAP_DOWN_MS) / SLAP_UP_MS));
      const k = down * (1 - up);
      // 쉬는 손이 등 위에 떠 있으면 어색해서 치는 순간에만 보인다
      hand.visible = sinceSlap < SLAP_DOWN_MS + SLAP_UP_MS;
      hand.position.lerpVectors(handRest, handHit, k);
      hand.position.x += slapSide * 0.06;
      hand.rotation.x = -0.5 * k;
    }

    if (cat) {
      squish = Math.max(0, squish - dt * 8);
      melt = Math.min(1, melt + (reaction === 'melt' ? dt * 1.5 : 0));
      const sy = 1 - 0.06 * squish - 0.14 * melt;
      const sxz = 1 + 0.04 * squish + 0.08 * melt;
      cat.scale.set(sxz, sy, sxz);
    }

    const showHearts = reaction === 'melt';
    heartClock += dtMs;
    hearts.forEach((h, i) => {
      h.visible = showHearts;
      if (!showHearts) return;
      const life =
        ((heartClock + (i * HEART_LIFE_MS) / HEART_COUNT) % HEART_LIFE_MS) / HEART_LIFE_MS;
      h.position.set(Math.sin(i * 2.4) * 0.28, 0.5 + life * 0.7, 0.15 + Math.cos(i * 1.7) * 0.12);
      h.scale.setScalar(0.12 * Math.sin(life * Math.PI));
    });
  };

  return {
    id: 'patChallenge',
    get taps() {
      return taps;
    },
    get reaction() {
      return reaction;
    },
    get finished() {
      return finished;
    },

    async load(e) {
      engine = e;
      const gltf = await loadGltf(CAT_URL);
      if (disposed) return;

      const group = new Group();
      group.name = 'PatChallenge';

      const floor = new Mesh(
        new CircleGeometry(4, 24),
        new MeshLambertMaterial({ color: '#c58f5e' }),
      );
      floor.rotation.x = -Math.PI / 2;
      const rug = new Mesh(
        new CircleGeometry(0.9, 24),
        new MeshLambertMaterial({ color: '#e98aa8' }),
      );
      rug.rotation.x = -Math.PI / 2;
      rug.position.y = 0.005;

      // 엉덩이가 화면을 향하도록 앞(+Z)을 뒤로 돌리고 살짝 비스듬히 둔다
      const model = cloneSkinned(gltf.scene);
      paintCat(model);
      model.rotation.y = Math.PI + 0.2;
      cat = model;

      hand = buildHand();
      hand.position.copy(handRest);
      hand.visible = false;

      const heartGeo = heartGeometry();
      const heartMat = new MeshBasicMaterial({ color: '#ff5f9e', side: DoubleSide });
      hearts = Array.from({ length: HEART_COUNT }, () => {
        const h = new Mesh(heartGeo, heartMat);
        h.visible = false;
        return h;
      });

      group.add(floor, rug, createBlobShadow(0.3), model, hand, ...hearts);
      e.scene.add(group);
      e.scene.background = new Color('#ffe7c4');
      root = group;

      const camera = e.camera;
      camera.position.set(0.12, 0.62, 1.05);
      camera.lookAt(0, 0.3, 0.05);
      camera.updateMatrixWorld();
      for (const h of hearts) h.quaternion.copy(camera.quaternion);

      mixer = new AnimationMixer(model);
      for (const clip of gltf.animations) actions.set(clip.name, mixer.clipAction(clip));
      play('idle', 0);
    },

    start(input: ActionStream, nowMs: number) {
      if (disposed) return;
      playStart = nowMs + PAT_COUNTDOWN_MS;
      lastFrameMs = nowMs;
      canvas = engine?.renderer.domElement ?? null;
      // 캔버스 탭은 이 게임이 직접 센다. 조이스틱·카메라 드래그가 끼어들지 않게 UI 표시를 붙인다
      canvas?.setAttribute(UI_ATTR, '');
      canvas?.addEventListener('pointerdown', onPointerDown);
      offAct = input.on('act', onTap);
      setHud({
        countdown: 3,
        caption: null,
        meterLabel: '만족도',
        showTimer: true,
        scoreUnit: '회',
        actionLabel: '팡팡!',
      });
      hudFrame.score('0');
      hudFrame.meter(0);
      hudFrame.timer((PAT_CHALLENGE_MS / 1000).toFixed(1));
    },

    update(dtMs) {
      if (disposed) return;
      animate(dtMs);
      const real = performance.now();
      // 엔진은 멈췄다 다시 도는 첫 프레임에 0을 준다
      if (dtMs === 0) pausedMs += real - lastFrameMs;
      lastFrameMs = real;
      const now = clock();
      if (now < playStart) {
        setHud({ countdown: Math.ceil((playStart - now) / 1000) });
        return;
      }
      const elapsed = now - playStart;
      setHud({ countdown: elapsed < 600 ? 0 : null });
      const remaining = Math.max(0, PAT_CHALLENGE_MS - elapsed);
      hudFrame.timer((remaining / 1000).toFixed(1));
      if (remaining > 0) return;
      setHud({ caption: '끝!', actionLabel: null });
      if (elapsed >= PAT_CHALLENGE_MS + PAT_END_HOLD_MS) finished = true;
    },

    result() {
      return { score: patChallengeScore(tapTimes, playStart), durationMs: PAT_CHALLENGE_MS };
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      offAct?.();
      offAct = null;
      if (canvas) {
        canvas.removeEventListener('pointerdown', onPointerDown);
        canvas.removeAttribute(UI_ATTR);
      }
      canvas = null;
      mixer?.stopAllAction();
      mixer = null;
      actions.clear();
      // 씅질이 glb 원본은 앱 내내 캐시에 두므로 복제본만 버린다(원본 자원은 공유 표시돼 건너뛴다)
      if (root) disposeObject(root);
      root = cat = hand = null;
      hearts = [];
      if (engine) engine.scene.background = null;
      engine = null;
    },
  };
}
