import { Mesh, BoxGeometry, MeshBasicMaterial, PerspectiveCamera, Scene } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getStage, mountStage } from './stage';

const frame: { cbs: ((dt: number) => void)[] } = { cbs: [] };
const fake = {
  running: false,
  scene: null as Scene | null,
  start: vi.fn(() => (fake.running = true)),
  stop: vi.fn(() => (fake.running = false)),
};

vi.mock('./engine', () => ({
  createEngine: () => ({
    get scene() {
      return fake.scene;
    },
    renderer: { info: { memory: { geometries: 0, textures: 0 } } },
    start: fake.start,
    stop: fake.stop,
    onFrame: (cb: (dt: number) => void) => {
      frame.cbs.push(cb);
      return () => (frame.cbs = frame.cbs.filter((c) => c !== cb));
    },
    setView: (s: Scene) => (fake.scene = s),
    dispose: vi.fn(),
  }),
}));
vi.mock('./quality', () => ({
  controlQuality: () => ({ fixed: false, choose: () => {}, dispose: () => {} }),
}));
vi.mock('./debugOverlay', () => ({ installDebugOverlay: () => () => {} }));

const tick = () => frame.cbs.forEach((cb) => cb(16));
let unmount: (() => void) | null = null;

afterEach(() => {
  unmount?.();
  unmount = null;
  frame.cbs = [];
});

describe('stage', () => {
  it('getStage는 캔버스가 걸릴 때까지 기다린다', async () => {
    const pending = getStage();
    const canvas = document.createElement('canvas');
    unmount = mountStage(canvas, document.body);
    await expect(pending).resolves.toHaveProperty('pushView');
    expect(canvas.style.visibility).toBe('hidden');
  });

  it('뷰를 밀면 아래 뷰의 프레임 콜백이 멈추고, 복귀하면 위 씬을 해제하고 다시 돈다', async () => {
    const canvas = document.createElement('canvas');
    unmount = mountStage(canvas, document.body);
    const stage = await getStage();

    const sandbox = new Scene();
    stage.pushView(sandbox, new PerspectiveCamera());
    expect(fake.running).toBe(true);
    expect(canvas.style.visibility).toBe('visible');
    const sandboxTick = vi.fn();
    stage.onFrame(sandboxTick);

    const game = new Scene();
    const geometry = new BoxGeometry();
    const disposeSpy = vi.spyOn(geometry, 'dispose');
    game.add(new Mesh(geometry, new MeshBasicMaterial()));
    const back = stage.pushView(game, new PerspectiveCamera());
    const gameTick = vi.fn();
    stage.onFrame(gameTick);
    expect(fake.scene).toBe(game);
    tick();
    expect(sandboxTick).not.toHaveBeenCalled();
    expect(gameTick).toHaveBeenCalledTimes(1);

    back();
    back();
    expect(fake.scene).toBe(sandbox);
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    tick();
    expect(sandboxTick).toHaveBeenCalledTimes(1);
    expect(gameTick).toHaveBeenCalledTimes(1);
  });

  it('이전 뷰가 없을 때 복귀하면 엔진을 멈추고 캔버스를 숨긴다', async () => {
    const canvas = document.createElement('canvas');
    unmount = mountStage(canvas, document.body);
    const stage = await getStage();
    const back = stage.pushView(new Scene(), new PerspectiveCamera());
    expect(fake.running).toBe(true);
    back();
    expect(fake.running).toBe(false);
    expect(canvas.style.visibility).toBe('hidden');
    expect(() => stage.onFrame(() => {})).toThrow();
  });
});
