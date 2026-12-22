import { flee366Days } from '@psv/game-core';
import {
  LANES,
  LANE_COUNT,
  LANE_WIDTH,
  MIRACLE_DAYS,
  baseSpeed,
  laneX,
  obstacleX,
  type Course,
  type Row,
} from './course';
import { OBSTACLES, type ObstacleKind } from './patterns';

/** 366일 도망의 규칙. three.js와 무관한 순수 계산이라 렌더 쪽은 이 상태를 그리기만 한다 */

export const MAX_HITS = 3;
export const MAX_BUGEO = 3;
export const EAT_MS = 2000;

export const START_GAP = 12;
/** 씅질이와의 거리가 이 이하면 붙잡힌다 */
export const CATCH_GAP = 1;
export const GAP_CAP = 21;

export const JUMP_MS = 600;
export const SLIDE_MS = 700;
export const JUMP_HEIGHT = 1.2;
/** 발이 이 높이 위에 있어야 낮은 장애물을 넘는다 */
const LOW_CLEAR_HEIGHT = 0.42;
const SLIDE_DOWN_MS = 100;
const SLIDE_UP_MS = 120;
/** 이만큼은 누워야 현수막 밑을 지난다 */
export const SLIDE_CLEAR = 0.8;
/** 동작이 끝나기 전 이 시간 안에 누른 점프·슬라이드는 기억했다가 끝나는 순간 이어서 한다 */
export const ACTION_BUFFER_MS = 250;

/** 닿기 직전 이 시간 안에 비키거나(레인) 뛰거나 누우면(동작) 아슬아슬 */
const NEAR_LANE_MS = 350;
const NEAR_ACTION_MS = 200;
export const NEAR_MISS_GAP = 1.2;

const CAT_RATIO_START = 0.95;
const CAT_RATIO_RAMP = 0.0014;
const CAT_RESTART_MS = 600;
const LANE_SPEED = 14;

const HIT_FACTOR = 0.35;
const HIT_HOLD_MS = 700;
const HIT_RECOVER_MS = 600;
const HIT_HALF_WIDTH = 1.0;
export const MAX_HALF_DEPTH = Math.max(...Object.values(OBSTACLES).map((o) => o.halfDepth));
const PICKUP_HALF_WIDTH = 0.9;
const PICKUP_HALF_DEPTH = 0.6;
const STEP_MS = 20;
const COURSE_LOOKAHEAD = 160;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 씅질이 속도 / 주민 기본 속도. 처음엔 느려 거리가 천천히 벌어지다가 35초쯤 뒤 역전된다 */
export const catRatio = (sec: number): number => CAT_RATIO_START + CAT_RATIO_RAMP * sec;

/** 씅질이 울음 간격(ms). 가까울수록 잦다 */
export function wailIntervalMs(gap: number): number {
  const k = clamp((gap - CATCH_GAP) / (20 - CATCH_GAP), 0, 1);
  return 3000 + k * 5000;
}

/** 화면에 그릴 씅질이 위치: 실제 거리를 카메라 안에 담기게 줄여 준다 */
export function catDisplayOffset(gap: number): number {
  return 1.2 + 2.2 * clamp((gap - CATCH_GAP) / 20, 0, 1);
}

/** 점프 k(0~1)만큼 지났을 때의 높이(m). 밖이면 땅 */
export const jumpArc = (k: number): number => (k > 0 && k < 1 ? 4 * JUMP_HEIGHT * k * (1 - k) : 0);

type Air = Pick<Flee366State, 'air' | 'airMs'>;

/** 지금 발이 떠 있는 높이(m) */
export const jumpHeight = (s: Air): number => (s.air === 'jump' ? jumpArc(s.airMs / JUMP_MS) : 0);

/** 지금 누운 정도 0~1 */
export const slideAmount = (s: Air): number =>
  s.air === 'slide'
    ? clamp(Math.min(s.airMs / SLIDE_DOWN_MS, (SLIDE_MS - s.airMs) / SLIDE_UP_MS), 0, 1)
    : 0;

/** 지금 자세로 그 장애물을 지날 수 있는지 */
function clears(s: Air, kind: ObstacleKind): boolean {
  const by = OBSTACLES[kind].clearBy;
  if (by === 'jump') return jumpHeight(s) >= LOW_CLEAR_HEIGHT;
  return by === 'slide' && slideAmount(s) >= SLIDE_CLEAR;
}

export type Flee366Event = 'hit' | 'pickup' | 'nearMiss' | 'miracle' | 'over';
export type OverReason = 'hits' | 'caught';
type Action = 'jump' | 'slide';
const ACTION_MS: Readonly<Record<Action, number>> = { jump: JUMP_MS, slide: SLIDE_MS };

export interface Flee366State {
  /** 달린 시간(일시 정지·카운트다운 제외) */
  elapsedMs: number;
  /** 달린 거리(m) */
  distance: number;
  /** 지금 속도(m/s), 걸려 감속 중이면 줄어든 값 */
  speed: number;
  /** 목표 레인 0~2 */
  lane: number;
  /** 실제 가로 위치(레인 사이를 부드럽게 오간다) */
  x: number;
  /** 점프·슬라이드 중인지. 그동안에도 레인은 옮길 수 있다 */
  air: 'ground' | Action;
  /** 지금 점프·슬라이드를 시작하고 흐른 시간 */
  airMs: number;
  hits: number;
  /** 아슬아슬하게 피한 횟수 */
  nearMiss: number;
  held: number;
  /** 씅질이와의 거리(m) */
  gap: number;
  /** 씅질이가 북어를 먹으며 멈춰 있는 남은 시간 */
  eatMs: number;
  /** 씅질이가 멈췄다 다시 달리는 정도 0~1 */
  catRun: number;
  /** 마지막으로 걸린 뒤 흐른 시간. 걸린 적 없으면 Infinity */
  sinceHitMs: number;
  over: OverReason | null;
  /** 367일을 넘겼는지 */
  miracle: boolean;
}

export interface Flee366Rules {
  readonly course: Course;
  readonly state: Readonly<Flee366State>;
  step(dtMs: number): readonly Flee366Event[];
  /** -1 왼쪽 / 1 오른쪽으로 한 레인. 끝에서는 그대로 */
  moveLane(dir: -1 | 1): void;
  /** 점프·슬라이드. 다른 동작 중이면 무시하되, 끝나기 직전이면 기억했다가 이어서 한다 */
  jump(): void;
  slide(): void;
  /** 북어를 던진다. 없거나 씅질이가 이미 먹는 중이면 false */
  throwBugeo(): boolean;
}

export function daysOf(state: Pick<Flee366State, 'elapsedMs'>): number {
  return flee366Days(Math.floor(state.elapsedMs));
}

/** 서버가 받는 점수·시간. score === flee366Days(durationMs)를 항상 지킨다 */
export function resultOf(state: Pick<Flee366State, 'elapsedMs'>): {
  score: number;
  durationMs: number;
} {
  const durationMs = Math.floor(state.elapsedMs);
  return { score: flee366Days(durationMs), durationMs };
}

const NO_EVENTS: readonly Flee366Event[] = [];

function slowFactor(sinceHitMs: number): number {
  if (sinceHitMs < HIT_HOLD_MS) return HIT_FACTOR;
  if (sinceHitMs < HIT_HOLD_MS + HIT_RECOVER_MS)
    return HIT_FACTOR + ((1 - HIT_FACTOR) * (sinceHitMs - HIT_HOLD_MS)) / HIT_RECOVER_MS;
  return 1;
}

export function createFlee366Rules(course: Course): Flee366Rules {
  const state: Flee366State = {
    elapsedMs: 0,
    distance: 0,
    speed: baseSpeed(0),
    lane: 1,
    x: 0,
    air: 'ground',
    airMs: 0,
    hits: 0,
    nearMiss: 0,
    held: 0,
    gap: START_GAP,
    eatMs: 0,
    catRun: 1,
    sinceHitMs: Number.POSITIVE_INFINITY,
    over: null,
    miracle: false,
  };
  let rowCursor = 0;
  let pickupCursor = 0;
  let queued: Action | null = null;
  // 아슬아슬 판정용: 마지막으로 한 동작과 마지막으로 떠난 레인
  let lastAction: Action | null = null;
  let actedAtMs = 0;
  let leftLane = -1;
  let leftAtMs = 0;

  const startAction = (action: Action) => {
    state.air = action;
    state.airMs = 0;
    lastAction = action;
    actedAtMs = state.elapsedMs;
  };

  const request = (action: Action) => {
    if (state.over) return;
    if (state.air === 'ground') startAction(action);
    else if (ACTION_MS[state.air] - state.airMs <= ACTION_BUFFER_MS) queued = action;
  };

  const stepAir = (dtMs: number) => {
    if (state.air === 'ground') return;
    state.airMs += dtMs;
    if (state.airMs < ACTION_MS[state.air]) return;
    state.air = 'ground';
    state.airMs = 0;
    if (queued) startAction(queued);
    queued = null;
  };

  /** 안 걸리고 막 지나온 줄을 간발로 피했는지 */
  const wasNear = (row: Row): boolean => {
    const reachedAtMs = (halfDepth: number) =>
      state.elapsedMs - ((state.distance - (row.d - halfDepth)) / state.speed) * 1000;
    const within = (kind: ObstacleKind, atMs: number, limitMs: number) => {
      const early = reachedAtMs(OBSTACLES[kind].halfDepth) - atMs;
      return early >= 0 && early <= limitMs;
    };
    const over = row.kinds[Math.round(state.x / LANE_WIDTH) + 1];
    if (over && OBSTACLES[over].clearBy === lastAction)
      return within(over, actedAtMs, NEAR_ACTION_MS);
    const left = row.kinds[leftLane];
    return !!left && within(left, leftAtMs, NEAR_LANE_MS);
  };

  const substep = (dtMs: number, events: Flee366Event[]) => {
    const dt = dtMs / 1000;
    const sec = state.elapsedMs / 1000;
    const prevD = state.distance;

    state.sinceHitMs += dtMs;
    const base = baseSpeed(sec);
    state.speed = base * slowFactor(state.sinceHitMs);
    state.distance += state.speed * dt;

    const targetX = laneX(state.lane);
    state.x += clamp(targetX - state.x, -LANE_SPEED * dt, LANE_SPEED * dt);

    stepAir(dtMs);

    if (state.eatMs > 0) {
      state.eatMs = Math.max(0, state.eatMs - dtMs);
      state.catRun = 0;
    } else {
      state.catRun = Math.min(1, state.catRun + dtMs / CAT_RESTART_MS);
    }
    const catSpeed = base * catRatio(sec) * state.catRun;
    state.gap = Math.min(GAP_CAP, state.gap + (state.speed - catSpeed) * dt);
    state.elapsedMs += dtMs;

    course.ensure(state.distance + COURSE_LOOKAHEAD);
    const rows = course.rows;
    for (let row = rows[rowCursor]; row && row.d + MAX_HALF_DEPTH < prevD; row = rows[rowCursor]) {
      rowCursor++;
      if (row.hit.includes(true) || !wasNear(row)) continue;
      state.nearMiss++;
      state.gap = Math.min(GAP_CAP, state.gap + NEAR_MISS_GAP);
      events.push('nearMiss');
    }
    for (let i = rowCursor; i < rows.length; i++) {
      const row = rows[i];
      if (!row || row.d - MAX_HALF_DEPTH > state.distance) break;
      for (const lane of LANES) {
        // 한 줄에는 한 번만 걸린다: 걸린 뒤 비키다 옆 장애물에 또 걸리지 않게
        if (row.hit.includes(true)) break;
        const kind = row.kinds[lane];
        if (!kind || clears(state, kind)) continue;
        const reach = OBSTACLES[kind].halfDepth;
        if (row.d - reach > state.distance || row.d + reach < prevD) continue;
        if (Math.abs(obstacleX(row, lane, state.distance) - state.x) >= HIT_HALF_WIDTH) continue;
        row.hit[lane] = true;
        state.hits++;
        state.sinceHitMs = 0;
        events.push('hit');
      }
    }

    const pickups = course.pickups;
    while (
      pickupCursor < pickups.length &&
      (pickups[pickupCursor]?.d ?? 0) + PICKUP_HALF_DEPTH < prevD
    )
      pickupCursor++;
    for (let i = pickupCursor; i < pickups.length; i++) {
      const p = pickups[i];
      if (!p || p.d - PICKUP_HALF_DEPTH > state.distance) break;
      if (p.taken || state.held >= MAX_BUGEO) continue;
      if (Math.abs(laneX(p.lane) - state.x) >= PICKUP_HALF_WIDTH) continue;
      p.taken = true;
      state.held++;
      events.push('pickup');
    }

    if (!state.miracle && flee366Days(Math.floor(state.elapsedMs)) >= MIRACLE_DAYS) {
      state.miracle = true;
      events.push('miracle');
    }

    if (state.hits >= MAX_HITS) state.over = 'hits';
    else if (state.gap <= CATCH_GAP) state.over = 'caught';
    if (state.over) events.push('over');
  };

  course.ensure(COURSE_LOOKAHEAD);

  return {
    course,
    state,
    step(dtMs) {
      if (state.over || !(dtMs > 0)) return NO_EVENTS;
      const events: Flee366Event[] = [];
      let left = dtMs;
      while (left > 1e-9 && !state.over) {
        const slice = Math.min(STEP_MS, left);
        substep(slice, events);
        left -= slice;
      }
      return events.length > 0 ? events : NO_EVENTS;
    },
    moveLane(dir) {
      if (state.over) return;
      const next = clamp(state.lane + dir, 0, LANE_COUNT - 1);
      if (next === state.lane) return;
      // 몸이 실제로 그 레인에 있다가 떠날 때만: 눌렀다 바로 되돌린 것은 피한 것이 아니다
      if (Math.abs(state.x - laneX(state.lane)) < HIT_HALF_WIDTH) {
        leftLane = state.lane;
        leftAtMs = state.elapsedMs;
      }
      state.lane = next;
    },
    jump: () => request('jump'),
    slide: () => request('slide'),
    throwBugeo() {
      if (state.over || state.held <= 0 || state.eatMs > 0) return false;
      state.held--;
      state.eatMs = EAT_MS;
      return true;
    },
  };
}
