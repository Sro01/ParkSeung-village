import { createRng, flee366Days } from '@psv/game-core';

/** 366일 도망의 규칙. three.js와 무관한 순수 계산이라 렌더 쪽은 이 상태를 그리기만 한다 */

export const LANE_COUNT = 3;
export const LANE_WIDTH = 1.8;
export const MAX_HITS = 3;
export const MAX_BUGEO = 3;
export const EAT_MS = 2000;
/** 이 날수를 넘기는 순간 "367일째의 기적" */
export const MIRACLE_DAYS = 367;

export const START_GAP = 8;
/** 씅질이와의 거리가 이 이하면 붙잡힌다 */
export const CATCH_GAP = 1;
export const GAP_CAP = 21;

const SPEED_START = 7.5;
const SPEED_RAMP = 0.08;
const SPEED_MAX = 14.5;
const CAT_RATIO_START = 0.95;
const CAT_RATIO_RAMP = 0.0014;
const CAT_RESTART_MS = 600;
const LANE_SPEED = 14;

const HIT_FACTOR = 0.35;
const HIT_HOLD_MS = 700;
const HIT_RECOVER_MS = 600;
const HIT_HALF_WIDTH = 1.0;
const HIT_HALF_DEPTH = 0.8;
const PICKUP_HALF_WIDTH = 0.9;

export const FIRST_ROW_D = 36;
export const MIN_ROW_SPACING = 12;
const START_ROW_SPACING = 24;
const COURSE_LOOKAHEAD = 160;
const STEP_MS = 20;

export type ObstacleKind = 'pot' | 'crate' | 'bench';
const KINDS: readonly ObstacleKind[] = ['pot', 'crate', 'bench'];

/** 한 줄 = 같은 거리에 놓인 레인별 장애물. 세 레인이 모두 막히는 줄은 만들지 않는다 */
export interface Row {
  d: number;
  kinds: readonly (ObstacleKind | null)[];
  hit: boolean[];
}

export interface Pickup {
  d: number;
  lane: number;
  taken: boolean;
}

export interface Course {
  readonly rows: readonly Row[];
  readonly pickups: readonly Pickup[];
  /** d미터 앞까지 코스를 만들어 둔다. 같은 시드는 언제나 같은 코스 */
  ensure(d: number): void;
}

export const laneX = (lane: number): number => (lane - 1) * LANE_WIDTH;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 달리는 속도(m/s). 경과 초에 따라 늘다가 멈춘다 */
export const baseSpeed = (sec: number): number =>
  Math.min(SPEED_MAX, SPEED_START + SPEED_RAMP * sec);

/** 씅질이 속도 / 주민 기본 속도. 처음엔 느려 거리가 천천히 벌어지다가 1분쯤 뒤 역전된다 */
export const catRatio = (sec: number): number => CAT_RATIO_START + CAT_RATIO_RAMP * sec;

/** 장애물 줄 사이 간격(m). 멀리 갈수록 촘촘해진다 */
export const rowSpacing = (d: number): number =>
  Math.max(MIN_ROW_SPACING, START_ROW_SPACING - d / 60);

/** 두 레인이 한꺼번에 막힐 확률 */
const doubleBlockChance = (d: number): number => clamp(0.1 + d / 1500, 0.1, 0.55);

/** 씅질이 울음 간격(ms). 가까울수록 잦다 */
export function wailIntervalMs(gap: number): number {
  const k = clamp((gap - CATCH_GAP) / (20 - CATCH_GAP), 0, 1);
  return 3000 + k * 5000;
}

/** 화면에 그릴 씅질이 위치: 실제 거리를 카메라 안에 담기게 줄여 준다 */
export function catDisplayOffset(gap: number): number {
  return 1.2 + 2.2 * clamp((gap - CATCH_GAP) / 20, 0, 1);
}

const BLOCK_SETS: readonly (readonly number[])[] = [[0], [1], [2], [0, 1], [0, 2], [1, 2]];

const freeLanes = (blocked: readonly boolean[]): number[] => [0, 1, 2].filter((l) => !blocked[l]);

/** 앞줄의 어느 빈 레인에 서 있든 한 칸 이동으로 다음 줄의 빈 레인에 닿는지 */
function reachable(prevFree: readonly number[], nextBlocked: readonly boolean[]): boolean {
  return prevFree.every((a) => [a - 1, a, a + 1].some((b) => b >= 0 && b <= 2 && !nextBlocked[b]));
}

export function createCourse(seed: string | number): Course {
  const rand = createRng(`flee366:${seed}`);
  const rows: Row[] = [];
  const pickups: Pickup[] = [];
  let rowsSincePickup = 0;

  const makeRow = (d: number, prevFree: readonly number[] | null): Row => {
    const doubles = rand() < doubleBlockChance(d);
    const candidates = BLOCK_SETS.filter(
      (set) =>
        set.length === (doubles ? 2 : 1) &&
        (prevFree === null ||
          reachable(
            prevFree,
            [0, 1, 2].map((l) => set.includes(l)),
          )),
    );
    // 두 칸 막기가 이어짐 조건에 안 맞으면 한 칸 막기로 낮춘다(가운데만 막는 줄은 언제나 이어진다)
    const pool =
      candidates.length > 0 ? candidates : BLOCK_SETS.filter((s) => s.length === 1 && s[0] === 1);
    const picked = pool[Math.floor(rand() * pool.length)] ?? [1];
    const kinds = [0, 1, 2].map((l) =>
      picked.includes(l) ? (KINDS[Math.floor(rand() * KINDS.length)] ?? 'crate') : null,
    );
    return { d, kinds, hit: [false, false, false] };
  };

  const extend = () => {
    const prev = rows[rows.length - 1];
    const d = prev ? prev.d + rowSpacing(prev.d) * (1 + 0.25 * rand()) : FIRST_ROW_D;
    const prevFree = prev ? freeLanes(prev.kinds.map((k) => k !== null)) : null;
    const row = makeRow(d, prevFree);
    rows.push(row);
    if (!prev) return;
    rowsSincePickup++;
    if (rowsSincePickup < 8 || rand() > 0.4) return;
    // 앞뒤 줄이 모두 비어 있는 레인에만 둔다: 줍느라 장애물에 걸리는 일이 없게
    const both = [0, 1, 2].filter((l) => prev.kinds[l] === null && row.kinds[l] === null);
    const lane = both[Math.floor(rand() * both.length)];
    if (lane === undefined) return;
    pickups.push({ d: (prev.d + row.d) / 2, lane, taken: false });
    rowsSincePickup = 0;
  };

  return {
    rows,
    pickups,
    ensure(d) {
      while ((rows[rows.length - 1]?.d ?? -1) < d) extend();
    },
  };
}

export type Flee366Event = 'hit' | 'pickup' | 'miracle' | 'over';
export type OverReason = 'hits' | 'caught';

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
  hits: number;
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
    speed: SPEED_START,
    lane: 1,
    x: 0,
    hits: 0,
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
    while (rowCursor < rows.length && (rows[rowCursor]?.d ?? 0) + HIT_HALF_DEPTH < prevD)
      rowCursor++;
    for (let i = rowCursor; i < rows.length; i++) {
      const row = rows[i];
      if (!row || row.d - HIT_HALF_DEPTH > state.distance) break;
      for (let lane = 0; lane < LANE_COUNT; lane++) {
        if (row.kinds[lane] === null || row.hit[lane]) continue;
        if (Math.abs(laneX(lane) - state.x) >= HIT_HALF_WIDTH) continue;
        row.hit[lane] = true;
        state.hits++;
        state.sinceHitMs = 0;
        events.push('hit');
      }
    }

    const pickups = course.pickups;
    while (pickupCursor < pickups.length && (pickups[pickupCursor]?.d ?? 0) + 0.6 < prevD)
      pickupCursor++;
    for (let i = pickupCursor; i < pickups.length; i++) {
      const p = pickups[i];
      if (!p || p.d - 0.6 > state.distance) break;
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
      state.lane = clamp(state.lane + dir, 0, LANE_COUNT - 1);
    },
    throwBugeo() {
      if (state.over || state.held <= 0 || state.eatMs > 0) return false;
      state.held--;
      state.eatMs = EAT_MS;
      return true;
    },
  };
}
