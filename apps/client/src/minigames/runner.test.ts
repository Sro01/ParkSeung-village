import { beforeEach, expect, it, vi } from 'vitest';
import type { Stage } from '@/render/stage';
import { pressHudAction } from '@/store/hud';
import { createFakeEngine } from './fakeEngine';
import { runMinigame } from './runner';
import type { Minigame } from './types';

const parts = vi.hoisted(() => ({ stage: null as unknown, game: null as unknown }));
vi.mock('@/render/stage', () => ({ getStage: () => Promise.resolve(parts.stage) }));
vi.mock('./registry', () => ({ loadMinigame: () => Promise.resolve(parts.game) }));

const engine = createFakeEngine();
let running = false;
let frame: (dtMs: number) => void = () => {};
engine.start = () => void (running = true);
engine.stop = () => void (running = false);

const turn = (innerWidth: number, innerHeight: number) => {
  Object.assign(window, { innerWidth, innerHeight });
  window.dispatchEvent(new Event('resize'));
};

const callbacks = () => ({ onStarted: vi.fn(), onFinished: vi.fn(), onError: vi.fn() });

beforeEach(() => {
  running = false;
  turn(844, 390);
  parts.game = {
    load: () => Promise.resolve(),
    start: vi.fn(),
    update: vi.fn(),
    finished: false,
    result: () => ({ score: 1, durationMs: 1 }),
    dispose: vi.fn(),
  } satisfies Partial<Minigame>;
  parts.stage = {
    engine,
    input: { trigger: vi.fn() },
    pushView: () => {
      engine.start();
      return () => engine.start();
    },
    onFrame: (cb: (dtMs: number) => void) => {
      frame = cb;
      return () => {};
    },
  } as unknown as Stage;
});

it('세로로 돌려 안내가 덮는 동안 멈췄다가 가로로 돌아오면 이어진다', async () => {
  const cb = callbacks();
  const quit = runMinigame('flee366', cb);
  await vi.waitFor(() => expect(cb.onStarted).toHaveBeenCalled());
  expect(running).toBe(true);
  turn(390, 844);
  expect(running).toBe(false);
  turn(844, 390);
  expect(running).toBe(true);
  quit();
});

it('세로인 채로 불러오기가 끝나면 가로로 돌릴 때까지 시작하지 않는다', async () => {
  turn(390, 844);
  const cb = callbacks();
  const quit = runMinigame('flee366', cb);
  await vi.waitFor(() => expect(cb.onStarted).toHaveBeenCalled());
  expect(running).toBe(false);
  turn(844, 390);
  expect(running).toBe(true);
  quit();
});

it('미니게임이 끝난 뒤에는 화면을 돌려도 마을이 멈추지 않는다', async () => {
  const cb = callbacks();
  const quit = runMinigame('flee366', cb);
  await vi.waitFor(() => expect(cb.onStarted).toHaveBeenCalled());
  turn(390, 844);
  quit();
  expect(running).toBe(true);
  turn(400, 844);
  expect(running).toBe(true);
});

it('멈춘 동안의 키·탭·행동 버튼은 게임에 닿지 않고, 다시 돌기 시작하면 닿는다', async () => {
  const heard = vi.fn();
  const act = (parts.stage as { input: { trigger: ReturnType<typeof vi.fn> } }).input.trigger;
  window.addEventListener('keydown', heard);
  engine.canvas.addEventListener('pointerdown', heard);
  const press = () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    engine.canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    pressHudAction();
    const n = heard.mock.calls.length + act.mock.calls.length;
    heard.mockClear();
    act.mockClear();
    return n;
  };
  const cb = callbacks();
  const quit = runMinigame('patChallenge', cb);
  await vi.waitFor(() => expect(cb.onStarted).toHaveBeenCalled());
  frame(16);
  expect(press()).toBe(3);

  turn(390, 844);
  expect(press()).toBe(0);
  turn(844, 390);
  // 게임 시계는 첫 프레임에 맞춰지므로 그 전의 입력도 받지 않는다
  expect(press()).toBe(0);
  frame(0);
  expect(press()).toBe(3);

  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  document.dispatchEvent(new Event('visibilitychange'));
  expect(press()).toBe(0);
  hidden.mockRestore();
  document.dispatchEvent(new Event('visibilitychange'));
  frame(0);
  expect(press()).toBe(3);

  turn(390, 844);
  quit();
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
  expect(heard).toHaveBeenCalledTimes(1);
  window.removeEventListener('keydown', heard);
  engine.canvas.removeEventListener('pointerdown', heard);
});
