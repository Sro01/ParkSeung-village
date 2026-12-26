/** 주민·씅질이의 바닥 위치(m)와 방향(라디안, three.js +Y 회전) */
export interface Pose {
  x: number;
  z: number;
  ry: number;
}

/** 원격 위치는 이만큼 과거 시점을 그린다(서버 패치 66ms보다 넉넉하게) */
export const INTERPOLATION_DELAY_MS = 100;
/** 스냅숏 사이가 이보다 멀면 걸은 것이 아니라 순간이동(재접속·위치 되돌림)으로 보고 바로 옮긴다 */
export const SNAP_DISTANCE = 4;
/** 이동 송신 간격(12.5Hz). 서버 버킷은 초당 20개 */
export const MOVE_SEND_INTERVAL_MS = 80;

const BUFFER_SPAN_MS = 1000;
// 이동은 약 83ms마다 보내는데 패치는 66ms마다 와서 도착 간격이 66·132ms로 들쭉날쭉하다.
// 도착 시각 대신 보낸 박자를 추정해 찍는다. 늦은 도착에 더 세게 맞춰야 다음 위치가 오기 전에 멈칫하지 않는다
const LATE_GAIN = 0.5;
const EARLY_GAIN = 0.05;
const PERIOD_GAIN = 0.05;
const PERIOD_MIN_MS = 60;
const PERIOD_MAX_MS = 110;
const PERIOD_START_MAX_MS = 84;
// 박자에서 이보다 늦으면 서 있다가 다시 움직인 것(또는 패치가 몰린 것)으로 본다
const RESYNC_MS = 80;
const SAME_POSE_EPSILON = 1e-3;
const TAU = Math.PI * 2;

interface Snapshot extends Pose {
  t: number;
}

interface Track {
  buf: Snapshot[];
  arrivedAt: number;
  /** 보내는 간격 추정값. 0이면 아직 모른다 */
  period: number;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** 새 스냅숏을 찍을 시각. track.period도 함께 맞춘다 */
function beat(track: Track, lastT: number, timeMs: number): number {
  const expected = lastT + track.period;
  const late = timeMs - expected;
  if (late > RESYNC_MS) return timeMs;
  // 몰려온 것은 한꺼번에 건너뛰지 않고 두 배까지만 빨리 따라잡는다
  if (late < -RESYNC_MS) return Math.max(timeMs + RESYNC_MS, lastT + track.period / 2);
  track.period = clamp(track.period + late * PERIOD_GAIN, PERIOD_MIN_MS, PERIOD_MAX_MS);
  return expected + late * (late > 0 ? LATE_GAIN : EARLY_GAIN);
}

/** a에서 b로 최단 방향으로 t만큼 돈 각도 */
export function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  else if (d < -Math.PI) d += TAU;
  return a + d * t;
}

const poseOf = (s: Snapshot): Pose => ({ x: s.x, z: s.z, ry: s.ry });

export interface Interpolator {
  /** 패치를 받은 시각(performance.now 기준)과 그때의 위치 */
  push(id: string, timeMs: number, pose: Pose): void;
  /** renderTimeMs보다 100ms 이전 시점의 위치. 스냅숏이 없으면 null */
  sample(id: string, renderTimeMs: number): Pose | null;
  remove(id: string): void;
  clear(): void;
  bufferSize(id: string): number;
}

export function createInterpolator(): Interpolator {
  const tracks = new Map<string, Track>();

  return {
    push(id, timeMs, pose) {
      if (![pose.x, pose.z, pose.ry].every(Number.isFinite)) return;
      let track = tracks.get(id);
      if (!track) {
        track = { buf: [], arrivedAt: timeMs, period: 0 };
        tracks.set(id, track);
      }
      const { buf } = track;
      const last = buf.at(-1);
      const next: Snapshot = { t: timeMs, x: pose.x, z: pose.z, ry: pose.ry };
      if (last) {
        const gap = timeMs - track.arrivedAt;
        // 패치는 누가 움직여도 온다. 이 주민의 새 자리가 아니면 박자로 세지 않는다
        if (gap < 0 || (pose.x === last.x && pose.z === last.z && pose.ry === last.ry)) return;
        if (gap === 0) {
          buf[buf.length - 1] = { ...next, t: last.t };
          return;
        }
        const first = track.period === 0;
        if (first) track.period = clamp(gap, PERIOD_MIN_MS, PERIOD_START_MAX_MS);
        if (Math.hypot(pose.x - last.x, pose.z - last.z) > SNAP_DISTANCE) buf.length = 0;
        else {
          if (!first || gap > PERIOD_MAX_MS) next.t = beat(track, last.t, timeMs);
          const shownT = timeMs - INTERPOLATION_DELAY_MS;
          // 화면은 이미 last에 닿아 서 있다. 그 자리에서 이어 출발해야 중간부터 튀지 않는다
          if (shownT > last.t) {
            buf.push({ ...last, t: shownT });
            next.t = Math.max(next.t, shownT + track.period);
          }
        }
      }
      track.arrivedAt = timeMs;
      buf.push(next);
      while (buf.length > 2 && (buf[1]?.t ?? timeMs) < timeMs - BUFFER_SPAN_MS) buf.shift();
    },

    sample(id, renderTimeMs) {
      const buf = tracks.get(id)?.buf;
      const first = buf?.[0];
      const last = buf?.at(-1);
      if (!buf || !first || !last) return null;
      const t = renderTimeMs - INTERPOLATION_DELAY_MS;
      if (t <= first.t) return poseOf(first);
      if (t >= last.t) return poseOf(last);
      for (let i = buf.length - 1; i > 0; i--) {
        const a = buf[i - 1];
        const b = buf[i];
        if (!a || !b || a.t > t) continue;
        const k = (t - a.t) / (b.t - a.t);
        return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, ry: lerpAngle(a.ry, b.ry, k) };
      }
      return poseOf(last);
    },

    remove(id) {
      tracks.delete(id);
    },

    clear() {
      tracks.clear();
    },

    bufferSize(id) {
      return tracks.get(id)?.buf.length ?? 0;
    },
  };
}

function samePose(a: Pose, b: Pose): boolean {
  return (
    Math.abs(a.x - b.x) < SAME_POSE_EPSILON &&
    Math.abs(a.z - b.z) < SAME_POSE_EPSILON &&
    Math.abs(a.ry - b.ry) < SAME_POSE_EPSILON
  );
}

export interface MoveThrottle {
  /** 매 프레임 불러도 된다. 간격이 지났고 마지막으로 보낸 값과 다를 때만 send. urgent면 간격을 기다리지 않는다 */
  update(pose: Pose, nowMs: number, urgent?: boolean): void;
  /** 서버가 정한 위치(입장·이동 거부)를 마지막으로 보낸 값으로 삼는다 */
  reset(pose: Pose): void;
}

export function createMoveThrottle(
  send: (pose: Pose) => void,
  intervalMs = MOVE_SEND_INTERVAL_MS,
): MoveThrottle {
  let lastSent: Pose | null = null;
  let lastAt = -Infinity;
  return {
    update(pose, nowMs, urgent = false) {
      if (lastSent && samePose(lastSent, pose)) return;
      if (!urgent && nowMs - lastAt < intervalMs) return;
      lastSent = { x: pose.x, z: pose.z, ry: pose.ry };
      lastAt = nowMs;
      send(lastSent);
    },
    reset(pose) {
      lastSent = { x: pose.x, z: pose.z, ry: pose.ry };
    },
  };
}
