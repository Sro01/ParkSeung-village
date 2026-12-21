import { applyAffinity, dayKey, findHideSpot, findPath, isPlausibleScore } from '@psv/game-core';
import { MAPS, PLAYER_WALK_SPEED, createProgress, type Vec2 } from '@psv/shared';
import { Group, Scene } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createActionStream, type ActionStream } from '@/input/actions';
import { canStand } from '@/render/sandbox/sandboxRules';
import { useMinigameHud } from '@/store/hud';
import { useProgressStore } from '@/store/progress';
import { createFakeEngine, fakeGltf } from '../fakeEngine';
import { createFindSeungjil, type FindSeungjilGame } from './index';
import {
  FIND_COUNTDOWN_MS,
  FIND_RADIUS,
  FIND_START,
  FIND_TIME_LIMIT_MS,
  FIRST_HINT_MS,
  HINT_MAX_MS,
  HINT_MIN_MS,
  HINT_NEAR_M,
  HINT_VERY_NEAR_M,
  createFindRules,
  hideSpotName,
  hintTier,
  minReachSeconds,
  nextHintDelayMs,
  seekSeconds,
} from './rules';

vi.mock('@/render/assets', () => ({
  loadGltf: vi.fn(() => Promise.resolve(fakeGltf(['idle', 'hide', 'meow']))),
  unloadGltf: vi.fn(() => Promise.resolve()),
}));
vi.mock('@/render/sandbox/mapBuilder', () => ({
  buildMap: vi.fn(() =>
    Promise.resolve({
      root: new Group(),
      background: null,
      fog: null,
      update() {},
      dispose() {},
    }),
  ),
}));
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
const audio = vi.hoisted(() => ({ meow: vi.fn(), setListener: vi.fn() }));
vi.mock('@/audio/audio', () => audio);
vi.mock('@/persistence/backupSync', () => ({
  cancelPendingBackup() {},
  installBackupOnHide() {},
  scheduleBackup() {},
}));

const map = MAPS.parkseung;
const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);
const HIDE: Vec2 = { x: 53.5, z: 5.5 };
const at = (dx: number): Vec2 => ({ x: HIDE.x + dx, z: HIDE.z });
/** 집 사이 골목을 따라 남쪽으로 d만큼 떨어진 곳(서 있을 수 있는 칸) */
const south = (d: number): Vec2 => ({ x: HIDE.x, z: HIDE.z + d });

describe('힌트 수치', () => {
  it('거리 단계는 12m·30m 경계로 나뉜다', () => {
    expect(hintTier(0)).toBe('veryNear');
    expect(hintTier(HINT_VERY_NEAR_M)).toBe('veryNear');
    expect(hintTier(HINT_VERY_NEAR_M + 0.1)).toBe('near');
    expect(hintTier(HINT_NEAR_M)).toBe('near');
    expect(hintTier(HINT_NEAR_M + 0.1)).toBe('far');
    expect(hintTier(90)).toBe('far');
  });

  it('힌트 간격은 6~10초 사이 난수', () => {
    expect(nextHintDelayMs(() => 0)).toBe(HINT_MIN_MS);
    expect(nextHintDelayMs(() => 0.999999)).toBeLessThanOrEqual(HINT_MAX_MS);
    expect(HINT_MIN_MS).toBe(6000);
    expect(HINT_MAX_MS).toBe(10_000);
    for (let i = 0; i < 50; i++) {
      const ms = nextHintDelayMs(Math.random);
      expect(ms).toBeGreaterThanOrEqual(HINT_MIN_MS);
      expect(ms).toBeLessThanOrEqual(HINT_MAX_MS);
    }
  });
});

describe('점수', () => {
  it('경과 ms를 소수 둘째 자리 초로 반올림한다', () => {
    expect(seekSeconds(12_344)).toBe(12.34);
    expect(seekSeconds(12_345)).toBe(12.35);
    expect(seekSeconds(2_000)).toBe(2);
    expect(seekSeconds(179_999)).toBe(180);
  });

  it('반올림한 점수는 서버 검사(isPlausibleScore)를 통과한다', () => {
    for (const ms of [2_000, 2_004, 2_005, 12_345, 59_999, 90_001, 179_994, 180_000]) {
      const score = seekSeconds(ms);
      expect(isPlausibleScore('findSeungjil', score, ms)).toBe(true);
    }
  });
});

describe('규칙: 시작·발견·제한 시간', () => {
  const rules = () => createFindRules(HIDE, () => 0.5);

  it('카운트다운 3초 동안은 시간이 흐르지 않고 발견도 못 한다', () => {
    const r = rules();
    r.step(FIND_COUNTDOWN_MS - 1, at(0));
    expect(r.state.phase).toBe('countdown');
    expect(r.state.elapsedMs).toBe(0);
    expect(r.find(at(0))).toBe(false);
    expect(r.step(1, at(0))).toContainEqual({ type: 'go' });
    expect(r.state.phase).toBe('playing');
  });

  it('카운트다운이 끝난 프레임의 남는 시간은 경과에 더한다', () => {
    const r = rules();
    r.step(FIND_COUNTDOWN_MS + 40, at(20));
    expect(r.state.elapsedMs).toBe(40);
  });

  it('3m 안에서만 발견: 3.0m는 되고 3.1m는 눌러도 무시', () => {
    const r = rules();
    r.step(FIND_COUNTDOWN_MS, at(20));
    r.step(5000, at(20));
    expect(r.canFind(at(FIND_RADIUS + 0.1))).toBe(false);
    expect(r.find(at(FIND_RADIUS + 0.1))).toBe(false);
    expect(r.state.phase).toBe('playing');
    expect(r.canFind(at(FIND_RADIUS))).toBe(true);
    expect(r.find(at(-FIND_RADIUS))).toBe(true);
    expect(r.state.phase).toBe('found');
  });

  it('발견하면 경과가 멈추고 결과는 점수·실제 진행 시간', () => {
    const r = rules();
    r.step(FIND_COUNTDOWN_MS, at(20));
    r.step(12_345, at(20));
    r.find(at(1));
    r.step(3000, at(1));
    expect(r.state.elapsedMs).toBe(12_345);
    expect(r.result()).toEqual({ score: 12.35, durationMs: 12_345 });
    const { score, durationMs } = r.result();
    expect(isPlausibleScore('findSeungjil', score, durationMs)).toBe(true);
  });

  it('180초를 넘기면 실패로 끝나고 이후 발견·힌트는 없다', () => {
    const r = rules();
    r.step(FIND_COUNTDOWN_MS, at(40));
    const events: string[] = [];
    for (let t = 0; t < FIND_TIME_LIMIT_MS + 5000; t += 100) {
      for (const e of r.step(100, at(40))) events.push(e.type);
    }
    expect(r.state.phase).toBe('timeout');
    expect(r.state.elapsedMs).toBe(FIND_TIME_LIMIT_MS);
    expect(events.filter((e) => e === 'timeout')).toHaveLength(1);
    expect(events.at(-1)).toBe('timeout');
    expect(r.find(at(1))).toBe(false);
    expect(r.canFind(at(1))).toBe(false);
  });

  it('179.9초에는 아직 찾을 수 있다', () => {
    const r = rules();
    r.step(FIND_COUNTDOWN_MS, at(40));
    r.step(FIND_TIME_LIMIT_MS - 100, at(40));
    expect(r.find(at(1))).toBe(true);
  });

  it('힌트: 시작 2.5초 뒤 처음, 이후 6~10초마다, 거리 단계는 그때 내 위치로', () => {
    const rand = vi.fn(() => 0);
    const r = createFindRules(HIDE, rand);
    r.step(FIND_COUNTDOWN_MS, at(50));
    const hints: { at: number; tier: string }[] = [];
    let t = 0;
    for (; t < 40_000; t += 100) {
      const me = t < 20_000 ? at(50) : at(20);
      for (const e of r.step(100, me)) {
        if (e.type === 'hint') hints.push({ at: t + 100, tier: e.tier });
      }
    }
    expect(FIRST_HINT_MS).toBe(2500);
    expect(hints[0]?.at).toBe(FIRST_HINT_MS);
    const gaps = hints.slice(1).map((h, i) => h.at - (hints[i]?.at ?? 0));
    for (const g of gaps) expect(g).toBe(HINT_MIN_MS);
    expect(hints[0]?.tier).toBe('far');
    expect(hints.at(-1)?.tier).toBe('near');
  });
});

describe('오늘의 숨는 곳', () => {
  it('같은 날은 어느 시각에 물어도 같은 곳', () => {
    const noon = Date.UTC(2026, 11, 20, 3, 0, 0);
    const key = dayKey(noon);
    expect(findHideSpot(key, map)).toEqual(findHideSpot(dayKey(noon + 3_600_000), map));
  });

  it('날짜가 바뀌면 위치가 바뀔 수 있다(30일 중 2곳 이상)', () => {
    const spots = new Set<string>();
    for (let d = 0; d < 30; d++) {
      const s = findHideSpot(dayKey(Date.UTC(2026, 11, 1 + d, 3)), map);
      spots.add(`${s.x},${s.z}`);
    }
    expect(spots.size).toBeGreaterThanOrEqual(2);
  });

  it('숨는 곳은 모두 서 있을 수 있는 칸이고 "○○ 근처" 이름이 있다', () => {
    for (const spot of map.hideSpots) {
      expect(canStand(map, spot.x, spot.z)).toBe(true);
      const name = hideSpotName(map, spot);
      expect(name.length).toBeGreaterThan(0);
      expect(name).not.toBe('마을 어딘가');
    }
  });
});

describe('2초 하한: 정직하게 2초 안에 찾을 수 없어야 한다', () => {
  const MARGIN_SEC = 2 + 0.3;

  it('시작 위치는 서 있을 수 있는 칸', () => {
    expect(canStand(map, FIND_START.x, FIND_START.z)).toBe(true);
  });

  it.each(map.hideSpots.map((s, i) => [i, s] as const))(
    '숨는 곳 %i: 시작에서 곧장 달려 3m 안에 들어가는 최소 시간이 2.3초 이상',
    (_i, spot) => {
      expect(minReachSeconds(FIND_START, spot)).toBeGreaterThanOrEqual(MARGIN_SEC);
      // 실제 길은 직선보다 길 수밖에 없다(참고: 경로 기준도 같은 선을 넘는다)
      const path = findPath(map, FIND_START, spot);
      expect(path).not.toBeNull();
      let len = 0;
      let prev = FIND_START;
      for (const p of path ?? []) {
        len += dist(prev, p);
        prev = p;
      }
      expect((len - FIND_RADIUS) / PLAYER_WALK_SPEED).toBeGreaterThanOrEqual(MARGIN_SEC);
    },
  );
});

describe('게임(가짜 엔진)', () => {
  let now = 1_000;
  let engine: ReturnType<typeof createFakeEngine>;
  let input: ActionStream;
  let game: FindSeungjilGame;
  // 숨는 곳이 집 사이 골목(HIDE)인 날을 찾아 쓴다(그 주변은 서 있을 수 있는 칸이라 걸어 볼 수 있다)
  const NOON = (() => {
    for (let d = 0; d < 400; d++) {
      const t = Date.UTC(2026, 11, 1 + d, 3);
      const s = findHideSpot(dayKey(t), map);
      if (s.x === HIDE.x && s.z === HIDE.z) return t;
    }
    throw new Error('골목에 숨는 날이 없다');
  })();

  async function begin(opts: { startAt?: Vec2; nowMs?: number; rand?: () => number } = {}) {
    engine = createFakeEngine();
    engine.setView(new Scene(), engine.camera);
    input = createActionStream(document.body);
    game = createFindSeungjil({ nowMs: NOON, rand: () => 0, ...opts });
    await game.load(engine);
    game.start(input, now);
  }

  const run = (ms: number, frame = 16) => {
    for (let t = 0; t < ms; t += frame) game.update(frame);
  };
  const hud = () => useMinigameHud.getState();

  beforeEach(() => {
    now = 1_000;
    audio.meow.mockClear();
    audio.setListener.mockClear();
    vi.spyOn(Date, 'now').mockImplementation(() => NOON);
    useProgressStore.setState({ progress: createProgress('p1', '찾는이', 'female', 1) });
  });

  afterEach(() => {
    game.dispose();
    input.dispose();
    engine.dispose();
    vi.restoreAllMocks();
  });

  it('오늘의 숨는 곳은 날짜가 같으면 같다', async () => {
    await begin();
    const first = { ...game.hideSpot };
    expect(first).toEqual(findHideSpot(dayKey(NOON), map));
    game.dispose();
    engine.dispose();
    input.dispose();
    await begin({ nowMs: NOON + 60_000 });
    expect(game.hideSpot).toEqual(first);
  });

  it('카운트다운 동안은 걷지 못하고 시작하면 키보드로 걷는다', async () => {
    await begin();
    expect(hud().countdown).toBe(3);
    const start = { ...game.position };
    expect(start).toEqual(FIND_START);

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    run(FIND_COUNTDOWN_MS - 100);
    expect(game.position).toEqual(start);

    run(1200);
    expect(game.phase).toBe('playing');
    expect(hud().countdown === null || hud().countdown === 0).toBe(true);
    // 카메라는 서쪽(yaw -90도)에서 동쪽을 보므로 W(앞) = 동쪽 = x 증가
    expect(game.position.x).toBeGreaterThan(start.x + 3);
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
    expect(audio.setListener).toHaveBeenCalled();
  });

  it('3m 밖에서는 행동 버튼이 없고 E를 눌러도 무시, 3m 안에서만 "찾았다!"', async () => {
    await begin({ startAt: south(FIND_RADIUS + 0.1) });
    run(FIND_COUNTDOWN_MS + 200);
    expect(hud().actionLabel).toBeNull();
    input.trigger('act');
    expect(game.phase).toBe('playing');

    game.dispose();
    engine.dispose();
    input.dispose();
    await begin({ startAt: south(FIND_RADIUS - 0.1) });
    run(FIND_COUNTDOWN_MS + 200);
    expect(hud().actionLabel).toBe('찾았다!');
  });

  it('발견: 점수·소리·친밀도, 같은 날 두 번째는 친밀도 0, 잠시 뒤 끝난다', async () => {
    await begin({ startAt: south(2.5) });
    run(FIND_COUNTDOWN_MS + 1000);
    const before = useProgressStore.getState().progress?.affinityPoints ?? 0;
    input.trigger('act');
    expect(game.phase).toBe('found');
    expect(game.finished).toBe(false);
    expect(audio.meow).toHaveBeenCalledWith('welcome', game.hideSpot);
    const gained = (useProgressStore.getState().progress?.affinityPoints ?? 0) - before;
    expect(gained).toBeGreaterThan(0);
    expect(hud().caption).toContain('찾았다');

    const { score, durationMs } = game.result();
    expect(score).toBe(seekSeconds(durationMs));
    expect(score * 1000).toBeLessThanOrEqual(durationMs + 1000);
    run(3000);
    expect(game.finished).toBe(true);

    // 같은 날 이미 받았으므로 다시 해도 오르지 않는다
    const again = applyAffinity(useProgressStore.getState().progress!, 'findSuccess', NOON);
    expect(again.gained).toBe(0);
  });

  it('찾기 성공으로 단계가 오르면 북어 보너스가 들어간다', async () => {
    useProgressStore.setState({
      progress: { ...createProgress('p1', '찾는이', 'female', 1), affinityPoints: 38, bugeo: 0 },
    });
    await begin({ startAt: south(2.5) });
    run(FIND_COUNTDOWN_MS + 1000);
    input.trigger('act');
    expect(useProgressStore.getState().progress).toMatchObject({ bugeo: 2, affinityBonusLevel: 2 });
  });

  it('힌트 애옹은 작은 애옹을 씅질이 위치에 내고 글자 힌트도 띄운다', async () => {
    await begin({ startAt: { x: 31.5, z: 21.5 } });
    run(FIND_COUNTDOWN_MS + FIRST_HINT_MS + 100);
    expect(audio.meow).toHaveBeenCalledWith('small', game.hideSpot);
    expect(hud().caption).toContain('애옹');
    expect(hud().meterLabel).toContain('가까');
  });

  it('180초가 지나면 못 찾은 채 끝: 기록 없이 안내만 남는다', async () => {
    await begin();
    run(FIND_COUNTDOWN_MS + FIND_TIME_LIMIT_MS + 1000, 100);
    expect(game.phase).toBe('timeout');
    expect(game.finished).toBe(false);
    expect(hud().caption).toContain('못 찾았어요');
    expect(hud().caption).toContain(hideSpotName(map, game.hideSpot));
    expect(hud().actionLabel).toBeNull();
    input.trigger('act');
    expect(game.phase).toBe('timeout');
  });

  it('dispose는 두 번 불러도 안전하고 HUD 구독을 정리한다', async () => {
    await begin();
    run(100);
    game.dispose();
    expect(() => game.dispose()).not.toThrow();
  });
});
