import { PROP_FOOTPRINTS, type MapDef, type PropKind, type Vec2 } from '@psv/shared';

/** 이 거리 안에서 행동 버튼을 누르면 찾은 것으로 친다 */
export const FIND_RADIUS = 3;
/** 이 게임의 걷기 속도(m/s). 마을 걷기 속도가 바뀌어도 랭킹 기록끼리 비교되게 따로 둔다 */
export const FIND_WALK_SPEED = 6;
export const FIND_TIME_LIMIT_MS = 180_000;
export const FIND_COUNTDOWN_MS = 3000;
/** 입구 아치에서 길을 들어온 자리. 가까운 숨는 곳도 정직하게 2초 안에 찾을 수 없게(걷기 속도 기준) 옮겼다 */
export const FIND_START: Readonly<Vec2> = { x: 18.5, z: 21.5 };

/** 처음 힌트는 걷기 시작하고 곧 들려줘 방법을 알린다 */
export const FIRST_HINT_MS = 2500;
export const HINT_MIN_MS = 6000;
export const HINT_MAX_MS = 10_000;
/** 소리가 30m에서 무음이라 같은 선에서 "가깝다"를 가른다 */
export const HINT_NEAR_M = 30;
export const HINT_VERY_NEAR_M = 12;
/** 아주 가까우면 "애옹"이 더 잦아져 가까워진 걸 소리로 느끼게 한다 */
export const HINT_VERY_NEAR_MIN_MS = 3000;
export const HINT_VERY_NEAR_MAX_MS = 5000;
/** 최근에 숨었던 자리를 이만큼 판 동안 피한다 */
export const RECENT_HIDE_KEEP = 3;

export type HintTier = 'far' | 'near' | 'veryNear';

export function hintTier(distance: number): HintTier {
  if (distance <= HINT_VERY_NEAR_M) return 'veryNear';
  if (distance <= HINT_NEAR_M) return 'near';
  return 'far';
}

export const HINT_TIER_TEXT: Readonly<Record<HintTier, string>> = {
  far: '멀어요',
  near: '가까워요',
  veryNear: '아주 가까워요!',
};
/** 게이지에 남겨 두는 마지막 힌트의 세기 */
export const HINT_TIER_METER: Readonly<Record<HintTier, number>> = {
  far: 1 / 3,
  near: 2 / 3,
  veryNear: 1,
};

export function nextHintDelayMs(rand: () => number, tier: HintTier = 'far'): number {
  const [min, max] =
    tier === 'veryNear'
      ? [HINT_VERY_NEAR_MIN_MS, HINT_VERY_NEAR_MAX_MS]
      : [HINT_MIN_MS, HINT_MAX_MS];
  return min + (max - min) * rand();
}

/** 최근 자리를 뺀 칸 중 하나를 고른다. 모두 막히면 전체에서 고른다 */
export function pickHideSpot(count: number, recent: readonly number[], rand: () => number): number {
  const open = Array.from({ length: count }, (_, i) => i).filter((i) => !recent.includes(i));
  const pool = open.length > 0 ? open : Array.from({ length: count }, (_, i) => i);
  return pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))] ?? 0;
}

export function pushRecent(recent: readonly number[], index: number): number[] {
  return [...recent, index].slice(-RECENT_HIDE_KEEP);
}

/** 점수 = 걸린 초(소수 둘째 자리 반올림). 서버 검사는 0.01초 단위까지만 받는다 */
export function seekSeconds(elapsedMs: number): number {
  return Math.round(elapsedMs / 10) / 100;
}

/**
 * 시작 위치에서 숨는 곳 3m 안에 닿는 데 걸리는 최소 시간(초). 벽이 없다고 치고 곧장 달린 직선 기준이라
 * 실제 길은 이보다 길다. 이 값이 서버의 2초 하한보다 충분히 커야 정직한 기록이 거부되지 않는다.
 */
export function minReachSeconds(start: Vec2, hide: Vec2): number {
  return (
    Math.max(0, Math.hypot(hide.x - start.x, hide.z - start.z) - FIND_RADIUS) / FIND_WALK_SPEED
  );
}

const NEARBY_NAMES: Partial<Record<PropKind, string>> = {
  gate_arch: '입구 아치',
  billboard: '전광판',
  sign_bugeo: '북어 간판',
  house_a: '집',
  house_b: '집',
  house_c: '집',
  tree: '나무',
  lamp: '가로등',
  bench: '벤치',
  flowerbed: '화단',
  minigame_gate: '미니게임 입구',
  seungjil_statue: '씅질이 석상',
};
const NAME_RANGE_M = 8;
const NAME_FALLBACK = '마을 어딘가';

/** 숨는 곳에서 가장 가까운 눈에 띄는 소품 이름. 실패 안내의 "○○ 근처"에 쓴다 */
export function hideSpotName(map: MapDef, spot: Vec2): string {
  let best = { d: NAME_RANGE_M, name: NAME_FALLBACK };
  for (const p of map.props) {
    const name = NEARBY_NAMES[p.kind];
    if (!name) continue;
    // 큰 소품은 중심이 아니라 가장자리 기준으로 가깝다고 본다
    const fp = PROP_FOOTPRINTS[p.kind];
    const d = Math.hypot(p.at.x - spot.x, p.at.z - spot.z) - Math.max(fp.w, fp.d) / 2;
    if (d < best.d) best = { d, name };
  }
  return best.name;
}

export type FindPhase = 'countdown' | 'playing' | 'found' | 'timeout';

export interface FindState {
  phase: FindPhase;
  /** 시작까지 남은 시간 */
  countdownMs: number;
  /** 카운트다운이 끝난 뒤 지난 시간. 찾거나 시간이 다하면 멈춘다 */
  elapsedMs: number;
}

export type FindEvent =
  { type: 'go' } | { type: 'hint'; tier: HintTier; distance: number } | { type: 'timeout' };

export interface FindRules {
  readonly state: Readonly<FindState>;
  step(dtMs: number, me: Vec2): FindEvent[];
  canFind(me: Vec2): boolean;
  /** 3m 안이고 진행 중이면 발견으로 바꾸고 true */
  find(me: Vec2): boolean;
  result(): { score: number; durationMs: number };
}

const distanceTo = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);

export function createFindRules(hide: Vec2, rand: () => number): FindRules {
  const state: FindState = { phase: 'countdown', countdownMs: FIND_COUNTDOWN_MS, elapsedMs: 0 };
  let hintInMs = FIRST_HINT_MS;

  const canFind = (me: Vec2) => state.phase === 'playing' && distanceTo(me, hide) <= FIND_RADIUS;

  return {
    state,
    step(dtMs, me) {
      const events: FindEvent[] = [];
      let dt = dtMs;
      if (state.phase === 'countdown') {
        state.countdownMs -= dt;
        if (state.countdownMs > 0) return events;
        dt = -state.countdownMs;
        state.countdownMs = 0;
        state.phase = 'playing';
        events.push({ type: 'go' });
      }
      if (state.phase !== 'playing') return events;

      state.elapsedMs += dt;
      if (state.elapsedMs >= FIND_TIME_LIMIT_MS) {
        state.elapsedMs = FIND_TIME_LIMIT_MS;
        state.phase = 'timeout';
        events.push({ type: 'timeout' });
        return events;
      }
      hintInMs -= dt;
      if (hintInMs <= 0) {
        const distance = distanceTo(me, hide);
        const tier = hintTier(distance);
        hintInMs = nextHintDelayMs(rand, tier);
        events.push({ type: 'hint', tier, distance });
      }
      return events;
    },
    canFind,
    find(me) {
      if (!canFind(me)) return false;
      state.phase = 'found';
      return true;
    },
    result() {
      return { score: seekSeconds(state.elapsedMs), durationMs: Math.floor(state.elapsedMs) };
    },
  };
}
