import { createRng } from '@psv/game-core';
import { LANES, type Row } from './course';
import { OBSTACLES, type Lane } from './patterns';
import { JUMP_MS, MAX_HALF_DEPTH, SLIDE_MS, type Flee366Rules } from './rules';

/** 테스트용 자동 주민. 규칙의 입력 함수(moveLane·jump·slide·throwBugeo)만 쓴다 */
export interface BotOptions {
  /** 줄을 알아본 뒤 몸이 움직이기까지(ms). 알아보는 때는 앞줄을 지난 순간, 자전거는 출발한 순간 */
  reactMs?: number;
  /** 점프·슬라이드를 누르는 시점의 오차(±ms) */
  jitterMs?: number;
  /** 줄 하나를 통째로 놓칠 확률 */
  lapse?: number;
  /** 점프·슬라이드를 모르는 주민 */
  lanesOnly?: boolean;
  /** 제자리로 지날 수 있어도 가끔 빈 옆 레인으로 옮긴다(여러 길을 훑는다) */
  roam?: boolean;
  /** 북어를 줍고 거리가 이보다 좁으면 던진다 */
  throwBelow?: number;
  seed?: number;
}

// 동작의 한가운데가 줄에 오도록 누르는 때
const JUMP_LEAD_MS = JUMP_MS / 2;
const SLIDE_LEAD_MS = SLIDE_MS / 2;

/** 매 틱 rules.step 앞에서 부르는 함수를 돌려준다 */
export function createBot(rules: Flee366Rules, opts: BotOptions = {}): () => void {
  const { reactMs = 0, jitterMs = 0, lapse = 0, lanesOnly, roam, throwBelow } = opts;
  const { state, course } = rules;
  const rand = createRng(`bot:${opts.seed ?? 0}`);
  let index = 0;
  let seenAtMs = 0;
  let sawBikeGo = false;
  let decided = false;
  let ignored = false;
  let leadShift = 0;

  const passed = (row: Row) => row.d + MAX_HALF_DEPTH < state.distance;
  const toward = (lane: number) => {
    if (lane < state.lane) rules.moveLane(-1);
    else if (lane > state.lane) rules.moveLane(1);
  };

  return () => {
    let row = course.rows[index];
    while (row && passed(row)) {
      row = course.rows[++index];
      seenAtMs = state.elapsedMs;
      sawBikeGo = false;
      decided = false;
      ignored = rand() < lapse;
      leadShift = (rand() * 2 - 1) * jitterMs;
    }
    if (!row) return;
    if (row.moving && !sawBikeGo) {
      if (state.distance < row.moving.startD) return;
      sawBikeGo = true;
      seenAtMs = Math.max(seenAtMs, state.elapsedMs);
    }
    if (state.elapsedMs < seenAtMs + reactMs) return;

    if (throwBelow !== undefined) {
      if (state.gap < throwBelow) rules.throwBugeo();
      const next = row;
      const fish = course.pickups.find((p) => !p.taken && p.d > state.distance && p.d < next.d);
      if (fish && fish.lane !== state.lane) {
        toward(fish.lane);
        return;
      }
    }
    if (ignored) return;

    const kinds = row.kinds;
    const free = LANES.filter((l) => Math.abs(l - state.lane) === 1 && kinds[l] === null);
    const pick = (): Lane | undefined => free[Math.floor(rand() * free.length)];
    const kind = kinds[state.lane];
    const by = kind ? OBSTACLES[kind].clearBy : null;
    if (!decided) {
      decided = true;
      const mustMove = by === 'none' || (lanesOnly && by !== null);
      const lane = mustMove || (roam && rand() < 0.5) ? pick() : undefined;
      if (lane !== undefined) {
        toward(lane);
        return;
      }
    }
    if (lanesOnly || by === null || by === 'none' || state.air !== 'ground') return;
    const leftMs = ((row.d - state.distance) / state.speed) * 1000;
    if (by === 'jump' && leftMs <= JUMP_LEAD_MS + leadShift) rules.jump();
    if (by === 'slide' && leftMs <= SLIDE_LEAD_MS + leadShift) rules.slide();
  };
}
