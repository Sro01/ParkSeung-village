import {
  CanvasTexture,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  WebGLRenderer,
} from 'three';
import { computeViewportSize } from '@/platform/viewport';
import { disposeObject, markShared } from './dispose';
import { captureZoom, createPipeline } from './pipeline';
import { captureRatioFor, pixelRatioFor, type QualityTier } from './quality';

// 탭 복귀·디버거 정지 뒤 첫 프레임에 물체가 순간이동하지 않게 한 프레임 시간을 자른다
export const MAX_FRAME_MS = 100;

export interface Engine {
  /** 지금 그리는 씬. 바꿀 때는 setView. */
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly renderer: WebGLRenderer;
  readonly quality: QualityTier;
  /** 캔버스의 CSS 픽셀 크기 */
  readonly size: { readonly width: number; readonly height: number };
  /** 직전 프레임에 스크립트가 쓴 시간(ms). GPU가 그리는 시간은 들어가지 않는다 */
  readonly scriptMs: number;
  /** 이번 프레임의 간격이 capture에 걸쳤다. 그때의 dtMs는 직전 프레임의 것이다 */
  readonly stalled: boolean;
  start(): void;
  stop(): void;
  /** 렌더 직전에 매 프레임 불린다. dtMs는 0~100. 반환값은 구독 해제. */
  onFrame(cb: (dtMs: number) => void): () => void;
  /** ratio = 픽셀 비율 상한. 없으면 그 단계의 기본값 */
  setQuality(tier: QualityTier, ratio?: number): void;
  /** 그릴 씬·카메라를 바꿔 끼운다. 이전 씬은 해제하지 않는다(부른 쪽이 disposeObject). */
  setView(scene: Scene, camera: PerspectiveCamera): void;
  /** 처음 그릴 때 끊기지 않게 장면의 셰이더를 미리 컴파일한다. setView 전에 기다린다 */
  prepare(scene: Scene, camera: PerspectiveCamera): Promise<void>;
  /** 지금 장면을 화면 화질과 상관없이 선명한 크기(captureRatioFor)로 한 프레임 그려 PNG data URL로 읽는다 */
  capture(): string;
  /** 루프·리스너를 모두 걷고 현재 씬과 렌더러를 해제한다. */
  dispose(): void;
}

export function createEngine(canvas: HTMLCanvasElement): Engine {
  const renderer = new WebGLRenderer({
    canvas,
    // 고밀도 화면은 픽셀 비율이 계단을 가려 주므로 MSAA 비용을 아낀다
    antialias: window.devicePixelRatio < 2,
    powerPreference: 'high-performance',
  });
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';

  const pipeline = createPipeline(renderer);

  let scene = new Scene();
  let camera = new PerspectiveCamera(50, 1, 0.1, 300);
  let quality: QualityTier = 'high';
  const size = { width: 1, height: 1 };

  let callbacks: ((dtMs: number) => void)[] = [];
  let wanted = false;
  let raf: number | null = null;
  let last: number | null = null;
  let disposed = false;
  let scriptMs = 0;
  let stalled = false;
  let dt = 0;
  let capturedAt = 0;

  const applyAspect = () => {
    camera.aspect = size.width / size.height;
    camera.updateProjectionMatrix();
  };

  const resize = () => {
    const box = canvas.parentElement;
    const fallback = computeViewportSize(window.visualViewport ?? null, window);
    size.width = Math.max(1, Math.round(box?.clientWidth || fallback.width));
    size.height = Math.max(1, Math.round(box?.clientHeight || fallback.height));
    renderer.setSize(size.width, size.height, false);
    applyAspect();
  };

  const tick = (now: number) => {
    raf = requestAnimationFrame(tick);
    // 사진 찍기에 걸친 간격은 흘리지 않고 직전 프레임만큼만 간다. Chromium은 찍은 뒤 첫 프레임에
    // 찍기 전 시각을 주므로, 직전 프레임의 시각이 찍기 끝(같은 시계)을 지날 때까지다
    stalled = dt > 0 && last !== null && last < capturedAt;
    if (!stalled) dt = last === null ? 0 : Math.min(Math.max(now - last, 0), MAX_FRAME_MS);
    last = now;
    const began = performance.now();
    for (const cb of callbacks) cb(dt);
    pipeline.render(scene, camera, dt);
    scriptMs = performance.now() - began;
  };

  const run = () => {
    if (raf !== null || !wanted || document.hidden || disposed) return;
    last = null;
    raf = requestAnimationFrame(tick);
  };

  const halt = () => {
    if (raf !== null) cancelAnimationFrame(raf);
    raf = null;
  };

  const onVisibility = () => (document.hidden ? halt() : run());
  document.addEventListener('visibilitychange', onVisibility);

  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
  if (observer) observer.observe(canvas.parentElement ?? canvas);
  else window.addEventListener('resize', resize);

  renderer.setPixelRatio(pixelRatioFor(quality, window.devicePixelRatio));
  pipeline.setQuality(quality);
  setBlobStrength(quality);
  resize();

  return {
    get scene() {
      return scene;
    },
    get camera() {
      return camera;
    },
    renderer,
    get quality() {
      return quality;
    },
    size,
    get scriptMs() {
      return scriptMs;
    },
    get stalled() {
      return stalled;
    },
    start() {
      wanted = true;
      run();
    },
    stop() {
      wanted = false;
      halt();
    },
    onFrame(cb) {
      // 프레임 도중 구독·해제해도 이번 프레임 순회가 흔들리지 않게 배열을 새로 만든다
      callbacks = [...callbacks, cb];
      return () => {
        callbacks = callbacks.filter((c) => c !== cb);
      };
    },
    setQuality(tier, ratio) {
      quality = tier;
      pipeline.setQuality(tier);
      setBlobStrength(tier);
      renderer.setPixelRatio(pixelRatioFor(tier, window.devicePixelRatio, ratio));
      renderer.setSize(size.width, size.height, false);
    },
    setView(nextScene, nextCamera) {
      scene = nextScene;
      camera = nextCamera;
      applyAspect();
    },
    prepare: (nextScene, nextCamera) => pipeline.prepare(nextScene, nextCamera),
    capture() {
      const gl = renderer.getContext();
      // 끊긴 컨텍스트의 캔버스는 오류 없이 투명한 PNG를 준다
      const assertAlive = () => {
        if (gl.isContextLost()) throw new Error('그래픽 연결이 끊겼다');
      };
      assertAlive();
      const screen = renderer.getPixelRatio();
      const [viewW = 0, viewH = 0] = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array;
      const sharp = captureRatioFor(
        window.devicePixelRatio,
        size.width,
        size.height,
        Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number, viewW, viewH),
      );
      try {
        renderer.setPixelRatio(sharp);
        // 메모리가 모자라면 캔버스보다 작은 버퍼가 잡혀 사진이 잘린다. 그때는 화면 크기로 찍는다
        if (gl.drawingBufferWidth < canvas.width || gl.drawingBufferHeight < canvas.height) {
          renderer.setPixelRatio(screen);
        }
        captureZoom.value = renderer.getPixelRatio() / screen;
        // preserveDrawingBuffer 없이는 그린 직후 같은 틱에서만 읽힌다. 시간은 흘리지 않는다
        pipeline.render(scene, camera, 0);
        const url = canvas.toDataURL('image/png');
        assertAlive();
        return url;
      } finally {
        captureZoom.value = 1;
        // 크기를 바꾸면 캔버스가 비므로 화면에 나가기 전에 다시 그린다
        renderer.setPixelRatio(screen);
        pipeline.render(scene, camera, 0);
        capturedAt = performance.now();
      }
    },
    dispose() {
      if (disposed) return;
      wanted = false;
      halt();
      disposed = true;
      callbacks = [];
      document.removeEventListener('visibilitychange', onVisibility);
      if (observer) observer.disconnect();
      else window.removeEventListener('resize', resize);
      disposeObject(scene);
      pipeline.dispose();
      renderer.dispose();
    },
  };
}

let blobParts: {
  geometry: PlaneGeometry;
  material: MeshBasicMaterial;
  instanced: MeshBasicMaterial;
} | null = null;

function blobShared() {
  if (blobParts) return blobParts;
  const geometry = new PlaneGeometry(1, 1);
  geometry.rotateX(-Math.PI / 2);
  const material = new MeshBasicMaterial({
    color: 0x000000,
    transparent: true,
    opacity: 0.38,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, '#fff');
    g.addColorStop(0.55, '#bbb');
    g.addColorStop(1, '#000');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    material.alphaMap = new CanvasTexture(canvas);
  }
  // 한 재질을 일반 메시와 인스턴스 메시가 같이 쓰면 three가 매 프레임 셰이더 키를 다시 만든다
  const instanced = material.clone();
  markShared(geometry, material, instanced);
  blobParts = { geometry, material, instanced };
  return blobParts;
}

/** 진짜 그림자가 있으면 블롭은 발밑이 닿은 자리만 짚는다 */
function setBlobStrength(tier: QualityTier): void {
  const { material, instanced } = blobShared();
  material.opacity = instanced.opacity = tier === 'low' || tier === 'bare' ? 0.38 : 0.2;
}

/** 여럿의 둥근 그림자를 한 번에 그린다. count와 행렬은 부르는 쪽이 채운다 */
export function createBlobShadows(capacity: number): InstancedMesh {
  const { geometry, instanced } = blobShared();
  const blobs = new InstancedMesh(geometry, instanced, capacity);
  blobs.renderOrder = -1;
  return blobs;
}

/** 바닥에 까는 둥근 그림자. 지오메트리·재질은 모든 블롭이 공유하므로 disposeObject가 건너뛴다. */
export function createBlobShadow(radius = 0.3): Mesh {
  const { geometry, material } = blobShared();
  const blob = new Mesh(geometry, material);
  blob.name = 'BlobShadow';
  blob.scale.set(radius * 2, 1, radius * 2);
  blob.position.y = 0.01;
  blob.renderOrder = -1;
  return blob;
}
