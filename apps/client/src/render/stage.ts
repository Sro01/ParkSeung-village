import { PerspectiveCamera, Scene } from 'three';
import { createActionStream, type ActionStream } from '@/input/actions';
import { installDebugOverlay } from './debugOverlay';
import { disposeObject } from './dispose';
import { createEngine, type Engine } from './engine';
import { controlQuality, type QualityChoice, type QualityControl } from './quality';

/**
 * 앱에 하나뿐인 3D 무대(캔버스·엔진·입력). 씬은 뷰 스택으로 쌓는다:
 * 맨 위 뷰만 그려지고 그 뷰에 묶인 프레임 콜백만 불린다. 뷰가 하나도 없으면 엔진을 멈추고 캔버스를 숨긴다.
 */
export interface Stage {
  readonly engine: Engine;
  readonly input: ActionStream;
  /** 화질이 고정이면 true, 자동이면 false */
  readonly qualityFixed: boolean;
  /**
   * 씬을 맨 위에 띄운다. 아래 뷰는 해제하지 않고 멈춘다(그 뷰의 stage.onFrame 콜백이 불리지 않는다).
   * 돌려준 함수를 부르면 이 뷰를 내리고 씬을 disposeObject한 뒤 아래 뷰로 복귀한다(두 번 불러도 안전).
   */
  pushView(scene: Scene, camera: PerspectiveCamera): () => void;
  /** 지금 맨 위 뷰에 묶이는 프레임 콜백. 뷰가 없으면 오류. 반환값은 해제 */
  onFrame(cb: (dtMs: number) => void): () => void;
}

interface View {
  scene: Scene;
  camera: PerspectiveCamera;
  callbacks: Set<(dtMs: number) => void>;
}

let current: Stage | null = null;
let quality: QualityControl | null = null;
let failure: unknown = null;
let waiters: { resolve(s: Stage): void; reject(e: unknown): void }[] = [];

/** 무대가 준비되면 돌려준다. GameCanvas가 아직 캔버스를 걸지 않았으면 걸 때까지 기다린다 */
export function getStage(): Promise<Stage> {
  if (current) return Promise.resolve(current);
  if (failure)
    return Promise.reject(failure instanceof Error ? failure : new Error(String(failure)));
  return new Promise((resolve, reject) => waiters.push({ resolve, reject }));
}

/** 설정에서 화질을 바꾸면 어느 장면에 있든 바로 적용한다. 무대가 없으면 다음에 걸 때 적용된다 */
export function setStageQuality(choice: QualityChoice): void {
  quality?.choose(choice);
}

/**
 * GameCanvas 전용. canvas에 엔진을, inputTarget(화면 전체 요소)에 입력을 건다. 반환값은 정리 함수.
 * 조이스틱·카메라 드래그는 캔버스 위에서 시작한 포인터만 잡으므로 뷰가 없어 캔버스가 숨은 화면에서는 입력이 끼어들지 않는다
 */
export function mountStage(
  canvas: HTMLCanvasElement,
  inputTarget: HTMLElement,
  choice: QualityChoice = 'auto',
): () => void {
  let engine: Engine;
  try {
    engine = createEngine(canvas);
  } catch (e) {
    // WebGL을 못 쓰는 기기: 3D가 필요한 화면이 오류를 받아 안내한다
    failure = e;
    for (const w of waiters) w.reject(e);
    waiters = [];
    return () => {
      failure = null;
    };
  }
  const input = createActionStream(inputTarget, canvas);
  const control = controlQuality(engine, choice);
  quality = control;
  const offDebug = installDebugOverlay(engine);
  const blank = { scene: new Scene(), camera: new PerspectiveCamera() };
  const stack: View[] = [];
  canvas.style.visibility = 'hidden';

  const show = () => {
    const top = stack.at(-1);
    if (top) {
      engine.setView(top.scene, top.camera);
      canvas.style.visibility = 'visible';
      engine.start();
    } else {
      engine.stop();
      // 내린 씬을 엔진이 붙잡고 있지 않게 빈 씬으로 바꿔 둔다
      engine.setView(blank.scene, blank.camera);
      canvas.style.visibility = 'hidden';
    }
  };

  const offFrame = engine.onFrame((dt) => {
    const top = stack.at(-1);
    if (top) for (const cb of top.callbacks) cb(dt);
  });

  const stage: Stage = {
    engine,
    input,
    get qualityFixed() {
      return control.fixed;
    },
    pushView(scene, camera) {
      const view: View = { scene, camera, callbacks: new Set() };
      stack.push(view);
      show();
      let popped = false;
      return () => {
        if (popped) return;
        popped = true;
        const i = stack.indexOf(view);
        if (i >= 0) stack.splice(i, 1);
        view.callbacks.clear();
        if (i === stack.length) show();
        disposeObject(view.scene);
      };
    },
    onFrame(cb) {
      const top = stack.at(-1);
      if (!top) throw new Error('띄운 뷰가 없다: pushView 다음에 onFrame을 건다');
      top.callbacks.add(cb);
      return () => {
        top.callbacks.delete(cb);
      };
    },
  };

  current = stage;
  failure = null;
  for (const w of waiters) w.resolve(stage);
  waiters = [];
  if (import.meta.env.DEV) exposeForE2e(engine);

  return () => {
    if (current === stage) current = null;
    if (quality === control) quality = null;
    offFrame();
    offDebug();
    control.dispose();
    input.dispose();
    for (const view of stack.splice(0)) disposeObject(view.scene);
    engine.dispose();
  };
}

// e2e가 미니게임 전후 GPU 자원 수(누수)를 비교할 수 있게 개발 서버에서만 연다
function exposeForE2e(engine: Engine): void {
  const w = window as Window & {
    __psvRendererMemory?: () => { geometries: number; textures: number };
  };
  w.__psvRendererMemory = () => ({ ...engine.renderer.info.memory });
}
