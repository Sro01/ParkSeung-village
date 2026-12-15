import { Group, Scene } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createActionStream } from '@/input/actions';
import { createFakeEngine, fakeGltf } from './fakeEngine';
import { MINIGAME_REGISTRY, isMinigameRegistered, loadMinigame } from './registry';

vi.mock('@/render/assets', () => ({
  loadGltf: vi.fn(() =>
    Promise.resolve(
      fakeGltf(['idle', 'walk', 'run', 'purr', 'patReact', 'loaf', 'nap', 'hide', 'wailFollow']),
    ),
  ),
  unloadGltf: vi.fn(() => Promise.resolve()),
}));
// 주민 glb는 가짜 모델로 만들 수 없어 366일 도망이 쓰는 주민 뷰만 빈 껍데기로 바꾼다
vi.mock('@/render/sandbox/avatars', () => ({
  createResidentView: vi.fn(() =>
    Promise.resolve({
      root: new Group(),
      setLocomotion() {},
      play() {},
      update() {},
      dispose() {},
    }),
  ),
}));
vi.mock('@/audio/audio', () => ({
  meow: vi.fn(),
  purr: vi.fn(),
  hiss: vi.fn(),
  setListener: vi.fn(),
}));

const ids = Object.keys(MINIGAME_REGISTRY) as (keyof typeof MINIGAME_REGISTRY)[];

describe('MINIGAME_REGISTRY', () => {
  it('적어도 궁디팡팡 챌린지가 등록돼 있다', () => {
    expect(ids).toContain('patChallenge');
  });

  it('등록되지 않은 게임은 조회 함수가 오류로 알린다', async () => {
    const missing = (['flee366', 'findSeungjil'] as const).filter(
      (id) => !isMinigameRegistered(id),
    );
    for (const id of missing) await expect(loadMinigame(id)).rejects.toThrow(id);
  });

  it.each(ids)('%s: 불러와 한 판 돌리고 dispose하면 씬 자식 수가 원래대로', async (id) => {
    const engine = createFakeEngine();
    engine.setView(new Scene(), engine.camera);
    const before = engine.scene.children.length;
    const game = await loadMinigame(id);
    expect(game.id).toBe(id);

    await game.load(engine);
    expect(engine.scene.children.length).toBeGreaterThan(before);

    const input = createActionStream(document.body);
    game.start(input, performance.now());
    for (let i = 0; i < 5; i++) game.update(16);
    expect(game.finished).toBe(false);

    game.dispose();
    expect(engine.scene.children.length).toBe(before);
    expect(engine.scene.background).toBeNull();
    // 두 번 불러도 안전
    game.dispose();
    input.dispose();
    engine.dispose();
  });
});
