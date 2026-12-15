import {
  CanvasTexture,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  WebGLRenderer,
} from 'three';
import { computeViewportSize } from '@/platform/viewport';
import { disposeObject, markShared } from './dispose';
import { pixelRatioFor, type QualityTier } from './quality';

// 탭 복귀·디버거 정지 뒤 첫 프레임에 물체가 순간이동하지 않게 한 프레임 시간을 자른다
const MAX_FRAME_MS = 100;

export interface Engine {
  /** 지금 그리는 씬. 바꿀 때는 setView. */
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly renderer: WebGLRenderer;
  readonly quality: QualityTier;
  /** 캔버스의 CSS 픽셀 크기 */
  readonly size: { readonly width: number; readonly height: number };
  start(): void;
  stop(): void;
  /** 렌더 직전에 매 프레임 불린다. dtMs는 0~100. 반환값은 구독 해제. */
  onFrame(cb: (dtMs: number) => void): () => void;
  setQuality(tier: QualityTier): void;
  /** 그릴 씬·카메라를 바꿔 끼운다. 이전 씬은 해제하지 않는다(부른 쪽이 disposeObject). */
  setView(scene: Scene, camera: PerspectiveCamera): void;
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

  let scene = new Scene();
  let camera = new PerspectiveCamera(50, 1, 0.1, 300);
  let quality: QualityTier = 'high';
  const size = { width: 1, height: 1 };

  let callbacks: ((dtMs: number) => void)[] = [];
  let wanted = false;
  let raf: number | null = null;
  let last: number | null = null;
  let disposed = false;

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
    const dt = last === null ? 0 : Math.min(Math.max(now - last, 0), MAX_FRAME_MS);
    last = now;
    for (const cb of callbacks) cb(dt);
    renderer.render(scene, camera);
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
    setQuality(tier) {
      quality = tier;
      renderer.setPixelRatio(pixelRatioFor(tier, window.devicePixelRatio));
      renderer.setSize(size.width, size.height, false);
    },
    setView(nextScene, nextCamera) {
      scene = nextScene;
      camera = nextCamera;
      applyAspect();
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
      renderer.dispose();
    },
  };
}

/**
 * 검은 씅질이의 형태가 읽히는 기본 조명: 반구광 + 앞옆 위의 해 + 카메라 반대편 위의 푸른 림.
 * 해와 림은 카메라가 +Z 쪽에서 -Z를 볼 때 기준이므로 `group.rotation.y = 카메라 yaw`로 맞춘다.
 */
export function createDefaultLights(): Group {
  const group = new Group();
  group.name = 'DefaultLights';

  const hemi = new HemisphereLight(new Color(0.88, 0.9, 0.93), new Color(0.55, 0.52, 0.46), 2.6);
  hemi.name = 'hemi';

  const sun = new DirectionalLight(0xffffff, 3);
  sun.name = 'sun';
  sun.position.set(0.32, 0.77, 0.56);

  const rim = new DirectionalLight(new Color(0.75, 0.85, 1.0), 1.6);
  rim.name = 'rim';
  rim.position.set(0, 0.57, -0.82);

  group.add(hemi, sun, rim);
  return group;
}

let blobParts: { geometry: PlaneGeometry; material: MeshBasicMaterial } | null = null;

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
  markShared(geometry, material);
  blobParts = { geometry, material };
  return blobParts;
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
