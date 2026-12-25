import { beforeEach, expect, it, vi } from 'vitest';
import type { Stage } from '@/render/stage';
import { createFakeEngine } from './fakeEngine';
import { runMinigame } from './runner';
import type { Minigame } from './types';

const parts = vi.hoisted(() => ({ stage: null as unknown, game: null as unknown }));
vi.mock('@/render/stage', () => ({ getStage: () => Promise.resolve(parts.stage) }));
vi.mock('./registry', () => ({ loadMinigame: () => Promise.resolve(parts.game) }));

const engine = createFakeEngine();
let running = false;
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
    onFrame: () => () => {},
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
