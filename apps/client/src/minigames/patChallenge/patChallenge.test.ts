import { PAT_CHALLENGE_MS } from '@psv/shared';
import { Scene } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { purr } from '@/audio/audio';
import { createActionStream, type ActionStream } from '@/input/actions';
import { useMinigameHud } from '@/store/hud';
import { createFakeEngine, fakeGltf } from '../fakeEngine';
import { createPatChallenge, type PatChallengeGame } from './index';
import {
  PAT_COUNTDOWN_MS,
  PAT_END_HOLD_MS,
  PAT_REACTION_TAPS,
  reactionFor,
  satisfactionFor,
} from './rules';

vi.mock('@/render/assets', () => ({
  loadGltf: vi.fn(() =>
    Promise.resolve(fakeGltf(['idle', 'purr', 'patReact', 'loaf', 'nap', 'bellyUp'])),
  ),
  unloadGltf: vi.fn(() => Promise.resolve()),
}));
vi.mock('@/audio/audio', () => ({ purr: vi.fn() }));

const T0 = 1000;
const PLAY = T0 + PAT_COUNTDOWN_MS;

let now = T0;
let engine: ReturnType<typeof createFakeEngine>;
let input: ActionStream;
let game: PatChallengeGame;

function tapAt(t: number, pointerId = 1) {
  now = t;
  engine.canvas.dispatchEvent(
    new PointerEvent('pointerdown', { pointerId, bubbles: true, pointerType: 'touch' }),
  );
}

function step(t: number) {
  now = t;
  game.update(16);
}

beforeEach(async () => {
  now = T0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  engine = createFakeEngine();
  engine.setView(new Scene(), engine.camera);
  input = createActionStream(document.body);
  game = createPatChallenge();
  await game.load(engine);
  game.start(input, T0);
});

afterEach(() => {
  game.dispose();
  input.dispose();
  engine.dispose();
  vi.restoreAllMocks();
});

describe('궁디팡팡 챌린지', () => {
  it('카운트다운 동안과 10초가 지난 뒤의 탭은 세지 않는다', () => {
    tapAt(T0 + 100);
    tapAt(PLAY - 1);
    expect(game.taps).toBe(0);
    tapAt(PLAY);
    tapAt(PLAY + PAT_CHALLENGE_MS - 1);
    tapAt(PLAY + PAT_CHALLENGE_MS);
    tapAt(PLAY + PAT_CHALLENGE_MS + 300);
    expect(game.taps).toBe(2);
    expect(game.result().score).toBe(2);
  });

  it('두 손가락이 동시에 누르면 각각 1회로 2회', () => {
    tapAt(PLAY + 500, 11);
    tapAt(PLAY + 500, 12);
    expect(game.taps).toBe(2);
  });

  it('Space/E는 1회씩, 키 반복은 세지 않는다', () => {
    now = PLAY + 200;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', repeat: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', repeat: true }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE' }));
    expect(game.taps).toBe(2);
  });

  it('HUD 행동 버튼(input.trigger("act"))도 1회', () => {
    now = PLAY + 200;
    input.trigger('act');
    expect(game.taps).toBe(1);
  });

  it('카운트다운 3·2·1을 HUD에 쓰고 10초 + 마무리 뒤 finished', () => {
    step(T0 + 10);
    expect(useMinigameHud.getState().countdown).toBe(3);
    step(T0 + 1500);
    expect(useMinigameHud.getState().countdown).toBe(2);
    step(PLAY + 50);
    expect(useMinigameHud.getState().countdown).toBe(0);
    step(PLAY + PAT_CHALLENGE_MS - 1);
    expect(game.finished).toBe(false);
    step(PLAY + PAT_CHALLENGE_MS);
    expect(useMinigameHud.getState().caption).toBe('끝!');
    expect(game.finished).toBe(false);
    step(PLAY + PAT_CHALLENGE_MS + PAT_END_HOLD_MS);
    expect(game.finished).toBe(true);
    expect(game.result()).toEqual({ score: 0, durationMs: PAT_CHALLENGE_MS });
  });

  it('앱을 내리거나 세로로 돌려 엔진이 멈췄던 시간은 세지 않는다', () => {
    tapAt(PLAY + 1000);
    step(PLAY + 1000);
    // 엔진은 다시 돌기 시작한 첫 프레임에 0을 준다
    now = PLAY + 9000;
    game.update(0);
    tapAt(PLAY + 9000);
    step(PLAY + PAT_CHALLENGE_MS + 7999);
    expect(useMinigameHud.getState().caption).not.toBe('끝!');
    step(PLAY + PAT_CHALLENGE_MS + 8000);
    expect(useMinigameHud.getState().caption).toBe('끝!');
    tapAt(PLAY + PAT_CHALLENGE_MS + 8000);
    expect(game.result().score).toBe(2);
  });

  it('탭 수에 따라 골골 → 꼬리 바짝 → 녹아내림, 단계에 들어설 때 골골 소리', () => {
    let t = PLAY + 10;
    const tapUntil = (n: number) => {
      while (game.taps < n) tapAt((t += 20));
    };
    tapUntil(PAT_REACTION_TAPS.purr - 1);
    expect(game.reaction).toBe('calm');
    tapUntil(PAT_REACTION_TAPS.purr);
    expect(game.reaction).toBe('purr');
    expect(useMinigameHud.getState().caption).toBe('골골골…');
    expect(purr).toHaveBeenCalledTimes(1);
    tapUntil(PAT_REACTION_TAPS.tailUp);
    expect(game.reaction).toBe('tailUp');
    tapUntil(PAT_REACTION_TAPS.melt);
    expect(game.reaction).toBe('melt');
    expect(useMinigameHud.getState().caption).toBe('녹아내리는 중…');
    step(t + 16);
  });

  it('dispose 뒤에는 탭을 받지 않고 캔버스의 data-ui 표시도 걷는다', () => {
    expect(engine.canvas.hasAttribute('data-ui')).toBe(true);
    game.dispose();
    tapAt(PLAY + 100);
    expect(game.taps).toBe(0);
    expect(engine.canvas.hasAttribute('data-ui')).toBe(false);
  });
});

describe('반응 단계 기준', () => {
  it('경계값', () => {
    expect(reactionFor(0)).toBe('calm');
    expect(reactionFor(PAT_REACTION_TAPS.purr)).toBe('purr');
    expect(reactionFor(PAT_REACTION_TAPS.tailUp - 1)).toBe('purr');
    expect(reactionFor(PAT_REACTION_TAPS.tailUp)).toBe('tailUp');
    expect(reactionFor(PAT_REACTION_TAPS.melt)).toBe('melt');
    expect(reactionFor(200)).toBe('melt');
  });

  it('만족도 게이지는 녹아내릴 때 가득', () => {
    expect(satisfactionFor(0)).toBe(0);
    expect(satisfactionFor(PAT_REACTION_TAPS.melt / 2)).toBeCloseTo(0.5);
    expect(satisfactionFor(PAT_REACTION_TAPS.melt)).toBe(1);
    expect(satisfactionFor(500)).toBe(1);
  });
});
