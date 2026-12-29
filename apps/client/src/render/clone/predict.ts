import {
  cloneAngle,
  cloneTicks,
  createCloneMotion,
  stepCloneMotion,
  wrapAngle,
  type CloneMotion,
} from '@psv/game-core';
import {
  CLONE_TUNING,
  type CloneAction,
  type CloneCatView,
  type CloneInput,
  type CloneMapDef,
  type CloneServerMessages,
} from '@psv/shared';
import type { Pose } from '@/net/interpolation';

const { tickMs, move, punch, bugeo } = CLONE_TUNING;

// 이보다 오래 멈춰 있었으면(가려진 탭) 밀린 틱을 한꺼번에 돌리지 않는다
const MAX_GAP_MS = 500;
/** 서버와의 틱 차이가 이만큼 달라졌으면 맞추지 않고 새 차이를 기준으로 삼는다 */
const RELOCK_TICKS = 6;
// 빠르기는 조금만 고쳐 걸음이 티 나지 않게 한다
const DRIFT_BLEND = 0.05;
const DRIFT_GAIN = 0.05;
const MAX_RATE = 0.05;

export interface TickClock {
  /** 지난 틱에서 다음 틱까지 지난 비율(0~1) */
  readonly alpha: number;
  /** 매 프레임: 이번에 돌릴 틱 수 */
  advance(nowMs: number): number;
  /** 서버의 틱이 왔다. 두 기기의 시계 빠르기가 달라 틱 수가 벌어지는 것을 막는다 */
  heard(serverTick: number, nowMs: number): void;
}

/** 서버와 같은 간격으로 가는 내 틱 */
export function createTickClock(): TickClock {
  let last: number | null = null;
  let count = 0;
  let alpha = 0;
  let lead: number | null = null;
  let drift = 0;
  return {
    get alpha() {
      return alpha;
    },
    advance(nowMs) {
      const gap = last === null ? 0 : Math.max(0, nowMs - last);
      last = nowMs;
      const rate = 1 - Math.min(MAX_RATE, Math.max(-MAX_RATE, drift * DRIFT_GAIN));
      alpha += gap > MAX_GAP_MS ? 0 : (gap * rate) / tickMs;
      const due = Math.floor(alpha);
      alpha -= due;
      count += due;
      return due;
    },
    heard(serverTick, nowMs) {
      const ahead = count + alpha + (last === null ? 0 : (nowMs - last) / tickMs) - serverTick;
      if (lead === null || Math.abs(ahead - lead) > RELOCK_TICKS) {
        lead = ahead;
        drift = 0;
      } else drift += (ahead - lead - drift) * DRIFT_BLEND;
    },
  };
}

// 상태에 싣느라 깎인 만큼은 같은 자리로 본다
const SAME_M = 0.005;
const SAME_RAD = 0.01;
// 어긋난 만큼을 화면에서 없애는 빠르기. 한 걸음(0.12m)이 어긋나도 걷는 속도보다 천천히 돌아온다
const SETTLE_TAU_MS = 150;
/** 이보다 멀면 걸어서 간 것이 아니라 바로 옮긴다 */
const SNAP_M = 3;
/** 서버의 답 없이 앞서 갈 수 있는 틱(약 1초). 끊긴 것을 아직 모를 때 멀리 가지 않게 한다 */
const MAX_AHEAD = 15;
// 입력이 서버에 닿는 때는 한 틱쯤 흔들린다. 이만큼까지는 서버가 아직 안 한 것으로 본다
const LATE_TICKS = 3;
// 서버가 조금 늦게 센 때에 눌러 냥펀치가 버려지지 않게 더 기다린다
const PUNCH_MARGIN = 2;
const SHIFT_BLEND = 0.2;
const SHIFT_HOLD = 0.75;
const PUNCH_WAIT = cloneTicks(punch.cooldownMs) + PUNCH_MARGIN;

/** 서버만 아는 동작. 남은 시간도 재지 않고 상태가 바뀔 때까지 그 자리에 둔다 */
const SERVER_ONLY: ReadonlySet<CloneAction> = new Set(['stun', 'hiss', 'fade', 'reveal']);
const FULL_TICKS: Partial<Readonly<Record<CloneAction, number>>> = {
  punch: cloneTicks(punch.swingMs),
  eat: cloneTicks(bugeo.eatMs),
};

/** 공개 상태에 실려 온 내 씅질이 */
export interface ServerCat {
  cat: Readonly<CloneCatView>;
  tick: number;
  ack: CloneServerMessages['ack'] | null;
  /** 먹은 북어 수 */
  eaten: number;
  /** 판이 끝나 서버가 입력을 받지 않는다 */
  over: boolean;
}

export interface ClonePredictor {
  /** 화면에서 지금 하고 있는 것 */
  readonly motion: Readonly<CloneMotion>;
  /** 냥펀치를 다시 할 수 있기까지 남은 비율(1 → 0) */
  readonly punchWait: number;
  /** 방금 보낸 입력의 번호. 다음 step이 그 입력을 처음 쓴다 */
  sent(seq: number): void;
  /** 한 틱 먼저 움직인다 */
  step(input: CloneInput): void;
  /** 서버가 정한 것에 맞춘다. alpha = 지금 그리는 틱 사이의 자리 */
  correct(server: ServerCat, alpha: number): void;
  /** 매 프레임: 틱 사이를 이은 그릴 자리 */
  pose(alpha: number, dtMs: number, out: Pose): Pose;
}

interface Step {
  /** 몇 번째 내 틱인지 */
  at: number;
  input: CloneInput;
  after: CloneMotion;
}

const near = (m: CloneMotion, cat: Readonly<CloneCatView>) =>
  m.action === cat.action &&
  Math.abs(m.x - cat.x) < SAME_M &&
  Math.abs(m.z - cat.z) < SAME_M &&
  Math.abs(wrapAngle(m.ry - cat.ry)) < SAME_RAD;

/**
 * 내 씅질이의 예측. 서버와 같은 `stepCloneMotion`으로 먼저 움직이고, 상태가 올 때마다 그 틱의 기록과 견줘
 * 다르면 서버 값에서 그 뒤 입력을 다시 돌린다. 서버 틱과 내 틱의 차이(shift)는 `ack`로 재고 웬만하면 그대로 둔다:
 * 입력이 닿는 때가 한 틱씩 흔들릴 때마다 따라가면 걸음이 앞뒤로 떨린다
 */
export function createClonePredictor(
  map: CloneMapDef,
  start: Readonly<CloneCatView>,
): ClonePredictor {
  let current: CloneMotion = { ...createCloneMotion(start, start.ry), action: start.action };
  let previous = current;
  /** 서버가 확인한 마지막 틱 */
  let base: Step['after'] = current;
  let baseAt = 0;
  /** 그 뒤에 앞서 간 틱들(at이 하나씩 는다) */
  let ahead: Step[] = [];
  let head = 0;

  const firstUse = new Map<number, number>();
  let firstSent: number | null = null;
  /** 내 틱 − 그것을 계산한 서버 틱 */
  let shift: number | null = null;
  let shiftSeen = 0;

  let serverTick = -Infinity;
  let last: Readonly<CloneCatView> | null = null;
  let actionSince = 0;
  let locked = SERVER_ONLY.has(start.action);
  /** 확인된 틱들에서 내가 하고 있던 것 */
  const trail: CloneAction[] = [];

  const off: Pose = { x: 0, z: 0, ry: 0 };
  const seen: Pose = { x: 0, z: 0, ry: 0 };

  /** 시작을 세는 동안의 틱은 움직이지 않는다 */
  const moves = (at: number) => serverTick >= 0 || (shift !== null && at - shift >= 0);

  const run = (from: CloneMotion, at: number, input: CloneInput): CloneMotion => {
    const m = { ...from };
    if (!moves(at)) return m;
    if (locked) {
      if (m.punchWait > 0) m.punchWait--;
      return m;
    }
    if (stepCloneMotion(map, m, input) === 'punch') m.punchWait = PUNCH_WAIT;
    return m;
  };

  const learnShift = (ack: ServerCat['ack']) => {
    const at = ack && firstUse.get(ack.seq);
    // 새로고침하기 전의 번호는 내 것이 아니다
    if (!ack || at === undefined || at === null) return;
    for (const seq of firstUse.keys()) if (seq <= ack.seq) firstUse.delete(seq);
    const found = at - ack.tick;
    if (shift === null || Math.abs(found - shiftSeen) > 2) {
      shift = shiftSeen = found;
      return;
    }
    shiftSeen += (found - shiftSeen) * SHIFT_BLEND;
    if (Math.abs(shiftSeen - shift) > SHIFT_HOLD) shift = Math.round(shiftSeen);
  };

  /** 기록과 다른 서버 값을 받아들인다. 상태에 없는 칸은 기록에서 잇는다 */
  const adopt = (mine: CloneMotion, cat: Readonly<CloneCatView>, dir: number | null) => {
    const m: CloneMotion = { ...mine, x: cat.x, z: cat.z, ry: cat.ry, dir: dir ?? mine.dir };
    if (cat.action === mine.action || (!locked && trail.includes(cat.action))) return m;
    const age = serverTick - actionSince;
    m.action = cat.action;
    m.left = Math.max(1, (FULL_TICKS[cat.action] ?? 0) - age);
    if (cat.action === 'punch') m.punchWait = Math.max(m.punchWait, PUNCH_WAIT - age);
    // 서버가 내 냥펀치를 받지 않았다
    else if (mine.action === 'punch' && mine.left > LATE_TICKS && !locked)
      m.punchWait = PUNCH_MARGIN;
    return m;
  };

  /** 이어진 두 틱의 자리로 서버가 걷고 있는 눈금을 안다. 벽에 비비는 중이면 모른다 */
  const walkedDir = (cat: Readonly<CloneCatView>, ticks: number): number | null => {
    if (!last || ticks !== 1 || cat.action !== 'walk') return null;
    const x = cat.x - last.x;
    const z = cat.z - last.z;
    if (Math.abs(Math.hypot(x, z) - (move.walkSpeed * tickMs) / 1000) > SAME_M) return null;
    return Math.round(Math.atan2(x, z) / cloneAngle(1));
  };

  const at = (alpha: number, out: Pose): Pose => {
    out.x = previous.x + (current.x - previous.x) * alpha + off.x;
    out.z = previous.z + (current.z - previous.z) * alpha + off.z;
    out.ry = wrapAngle(previous.ry + wrapAngle(current.ry - previous.ry) * alpha + off.ry);
    return out;
  };

  return {
    get motion() {
      return current;
    },
    get punchWait() {
      return Math.min(1, current.punchWait / PUNCH_WAIT);
    },
    sent(seq) {
      firstUse.set(seq, head + 1);
      firstSent ??= head + 1;
    },
    step(input) {
      previous = current;
      if (ahead.length >= MAX_AHEAD) return;
      head++;
      current = run(current, head, input);
      ahead.push({ at: head, input, after: current });
    },
    correct({ cat, tick, ack, eaten, over }, alpha) {
      const ticks = tick - serverTick;
      if (ticks <= 0) return;
      serverTick = tick;
      if (last?.action !== cat.action) actionSince = tick;
      const dir = walkedDir(cat, ticks);
      last = { ...cat };
      learnShift(ack);

      let cut = shift === null ? (firstSent ?? head + 1) - 1 : tick + shift;
      if (cut > head) {
        // 내 틱이 밀렸다. 서버가 있는 데서 다시 앞서 간다
        if (shift !== null) shift = shiftSeen = head - tick;
        cut = head;
      }
      cut = Math.max(cut, baseAt);
      const mine = ahead[cut - baseAt - 1]?.after ?? base;
      ahead = ahead.slice(cut - baseAt);
      baseAt = cut;

      const wasLocked = locked;
      locked = over || SERVER_ONLY.has(cat.action);
      trail.push(mine.action);
      if (trail.length > LATE_TICKS) trail.shift();
      if (locked || wasLocked) trail.length = 0;
      const same = near(mine, cat) && mine.eaten === eaten;
      base = same ? mine : { ...adopt(mine, cat, dir), eaten };
      if (same && locked === wasLocked) return;

      const { x, z, ry } = at(alpha, seen);
      const old = current;
      const started = base.action !== mine.action ? base.action : null;
      let m = base;
      let before: CloneMotion | null = null;
      for (const s of ahead) {
        before = m;
        // 서버가 먼저 시작한 동작을 또 누른 것으로 치면 그루밍·식빵은 도로 풀린다
        const input = s.input.act === started ? { ...s.input, act: null } : s.input;
        m = s.after = run(m, s.at, input);
      }
      current = m;
      // 앞서 간 틱이 없으면 하던 걸음을 그대로 옮겨 틱 사이가 끊기지 않게 한다
      previous = before ?? {
        ...previous,
        x: previous.x + m.x - old.x,
        z: previous.z + m.z - old.z,
        ry: previous.ry + m.ry - old.ry,
      };
      at(alpha, seen);
      off.x += x - seen.x;
      off.z += z - seen.z;
      off.ry = wrapAngle(off.ry + ry - seen.ry);
      if (Math.hypot(off.x, off.z) > SNAP_M) off.x = off.z = off.ry = 0;
    },
    pose(alpha, dtMs, out) {
      const keep = Math.exp(-dtMs / SETTLE_TAU_MS);
      off.x *= keep;
      off.z *= keep;
      off.ry *= keep;
      return at(alpha, out);
    },
  };
}
