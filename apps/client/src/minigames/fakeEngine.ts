import { AnimationClip, Group, PerspectiveCamera, Scene, type WebGLRenderer } from 'three';
import type { GLTF } from '@/render/assets';
import type { Engine } from '@/render/engine';

/** jsdom에는 WebGL이 없어 미니게임 테스트가 쓰는 최소 엔진. 그리기만 빠졌다 */
export function createFakeEngine(): Engine & { canvas: HTMLCanvasElement } {
  let scene = new Scene();
  let camera = new PerspectiveCamera(50, 844 / 390, 0.1, 300);
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  return {
    canvas,
    get scene() {
      return scene;
    },
    get camera() {
      return camera;
    },
    renderer: { domElement: canvas } as unknown as WebGLRenderer,
    quality: 'high',
    size: { width: 844, height: 390 },
    scriptMs: 0,
    stalled: false,
    start() {},
    stop() {},
    onFrame: () => () => {},
    setQuality() {},
    setView(nextScene, nextCamera) {
      scene = nextScene;
      camera = nextCamera;
    },
    prepare: () => Promise.resolve(),
    capture: () => '',
    dispose() {
      canvas.remove();
    },
  };
}

/** glb 대신 넣는 빈 모델. 미니게임이 이름으로 찾는 클립은 빈 트랙으로 둔다 */
export function fakeGltf(clipNames: readonly string[]): GLTF {
  const scene = new Group();
  scene.name = 'FakeModel';
  return {
    scene,
    scenes: [scene],
    animations: clipNames.map((name) => new AnimationClip(name, 1, [])),
    cameras: [],
    asset: {},
    parser: undefined as unknown as GLTF['parser'],
    userData: {},
  };
}
