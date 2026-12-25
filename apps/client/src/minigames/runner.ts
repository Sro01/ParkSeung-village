import type { MinigameId } from '@psv/shared';
import { PerspectiveCamera, Scene } from 'three';
import { isPortrait, onViewportChange, readViewportSize } from '@/platform/viewport';
import { getStage } from '@/render/stage';
import { resetHud, setHudActionHandler } from '@/store/hud';
import { loadMinigame } from './registry';
import type { Minigame } from './types';

export interface RunCallbacks {
  /** 불러오기가 끝나 start를 불렀다 */
  onStarted(): void;
  onFinished(result: { score: number; durationMs: number }): void;
  onError(error: unknown): void;
}

/**
 * 무대에 빈 씬을 띄우고 미니게임을 load → start → 매 프레임 update → finished면 result → dispose로 돌린다.
 * 세로로 돌려 안내가 화면을 덮는 동안은 앱을 내렸을 때처럼 엔진을 멈춘다.
 * 아래에 있던 뷰(샌드박스)는 해제하지 않고 멈췄다가 끝나면 그대로 복귀한다. 반환값은 도중 나가기(기록 없음).
 */
export function runMinigame(id: MinigameId, cb: RunCallbacks): () => void {
  let aborted = false;
  let game: Minigame | null = null;
  let leaveView: (() => void) | null = null;
  let offFrame: (() => void) | null = null;
  let offViewport: (() => void) | null = null;

  // 멈춘 동안 받은 입력은 기록에 넣지 않는다. 다시 돌기 시작한 첫 프레임까지 막는다
  let held = false;
  const block = (e: Event) => {
    if (held) e.stopImmediatePropagation();
  };
  const onVisibility = () => {
    if (document.hidden) held = true;
  };

  const cleanup = () => {
    for (const type of ['keydown', 'pointerdown']) window.removeEventListener(type, block, true);
    document.removeEventListener('visibilitychange', onVisibility);
    offFrame?.();
    offFrame = null;
    offViewport?.();
    offViewport = null;
    setHudActionHandler(null);
    game?.dispose();
    game = null;
    leaveView?.();
    leaveView = null;
    resetHud();
  };

  void (async () => {
    try {
      resetHud();
      const [stage, loaded] = await Promise.all([getStage(), loadMinigame(id)]);
      if (aborted) return;
      game = loaded;
      leaveView = stage.pushView(new Scene(), new PerspectiveCamera(50, 1, 0.1, 300));
      await loaded.load(stage.engine);
      if (aborted) return;

      await stage.engine.prepare(stage.engine.scene, stage.engine.camera);
      if (aborted) return;

      setHudActionHandler(() => {
        if (!held) stage.input.trigger('act');
      });
      for (const type of ['keydown', 'pointerdown']) window.addEventListener(type, block, true);
      document.addEventListener('visibilitychange', onVisibility);
      loaded.start(stage.input, performance.now());
      offFrame = stage.onFrame((dt) => {
        loaded.update(dt);
        held = false;
        if (!loaded.finished || aborted) return;
        aborted = true;
        const result = loaded.result();
        cleanup();
        cb.onFinished(result);
      });
      const holdInPortrait = () => {
        if (!isPortrait(readViewportSize())) return stage.engine.start();
        held = true;
        stage.engine.stop();
      };
      offViewport = onViewportChange(holdInPortrait);
      holdInPortrait();
      cb.onStarted();
    } catch (e) {
      if (aborted) return;
      aborted = true;
      cleanup();
      cb.onError(e);
    }
  })();

  return () => {
    if (aborted) return;
    aborted = true;
    cleanup();
  };
}
