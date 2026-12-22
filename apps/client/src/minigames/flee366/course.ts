import { createRng, flee366Days } from '@psv/game-core';
import { FLEE_DAYS_PER_SEC } from '@psv/shared';
import {
  OBSTACLES,
  PATTERNS,
  mirrorPattern,
  type Lane,
  type Lanes,
  type ObstacleKind,
  type PatternDef,
  type PatternRow,
} from './patterns';

/** 달리는 속도 곡선과, 그 속도에 맞춰 시간 간격으로 줄을 놓는 코스 */

export const LANE_COUNT = 3;
export const LANE_WIDTH = 1.8;
export const LANES: readonly Lane[] = [0, 1, 2];
/** 이 날수를 넘기는 순간 "367일째의 기적" */
export const MIRACLE_DAYS = 367;

const SPEED_START = 7.5;
const SPEED_RAMP = 0.08;
const SPEED_MAX = 14.5;
/** 367일째부터 이만큼 더 빨라진다(m/s). MIRACLE_BOOST_SEC에 걸쳐 오른다 */
const MIRACLE_BOOST = 2;
const MIRACLE_BOOST_SEC = 10;
const MIRACLE_SEC = MIRACLE_DAYS / FLEE_DAYS_PER_SEC;
const RAMP_SEC = (SPEED_MAX - SPEED_START) / SPEED_RAMP;

/** 첫 줄이 오는 시각(초) */
export const FIRST_ROW_SEC = 2.4;
const REST_START_SEC = 2;
const REST_RAMP = 0.013;
export const REST_MIN_SEC = 1.05;
const REST_JITTER = 0.12;
/** 자전거는 만나기 이만큼 전(초)에 출발해, 그다음 값만큼 전에 다 건너간다 */
const BIKE_GO_SEC = 1.2;
const BIKE_DONE_SEC = 0.6;

/** 새로 열린 패턴 묶음을 골라 보여 주는 비율 */
const NEWEST_CHANCE = 0.45;
const PICKUP_MIN_ROWS = 8;
const PICKUP_CHANCE = 0.4;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 달리는 속도(m/s). 천천히 늘다가 멈추고, 367일째부터 한 단계 더 빨라진다 */
export const baseSpeed = (sec: number): number =>
  Math.min(SPEED_MAX, SPEED_START + SPEED_RAMP * sec) +
  MIRACLE_BOOST * clamp((sec - MIRACLE_SEC) / MIRACLE_BOOST_SEC, 0, 1);

/** 한 번도 안 걸리고 sec초 달렸을 때의 거리(m) = baseSpeed의 적분 */
export function distanceAt(sec: number): number {
  const ramp = Math.min(sec, RAMP_SEC);
  const boost = clamp(sec - MIRACLE_SEC, 0, MIRACLE_BOOST_SEC);
  return (
    SPEED_START * ramp +
    (SPEED_RAMP * ramp * ramp) / 2 +
    SPEED_MAX * (sec - ramp) +
    (MIRACLE_BOOST * boost * boost) / (2 * MIRACLE_BOOST_SEC) +
    MIRACLE_BOOST * Math.max(0, sec - MIRACLE_SEC - MIRACLE_BOOST_SEC)
  );
}

/** 패턴과 패턴 사이 쉬는 시간(초). 멀리 갈수록 짧아진다 */
export const restSec = (sec: number): number =>
  Math.max(REST_MIN_SEC, REST_START_SEC - REST_RAMP * sec);

export const laneX = (lane: number): number => (lane - 1) * LANE_WIDTH;

/** 한 줄 = 같은 거리에 놓인 레인별 장애물 */
export interface Row {
  d: number;
  kinds: Lanes;
  hit: boolean[];
  /** 자전거가 건너오는 줄: 주민이 startD~endD를 달리는 동안 from → to(kinds의 bike 자리) */
  moving?: { from: Lane; to: Lane; startD: number; endD: number };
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

/** 주민이 distance를 달리고 있을 때 그 레인 장애물의 가로 위치. 충돌과 그림이 같이 쓴다 */
export function obstacleX(row: Row, lane: number, distance: number): number {
  const m = row.moving;
  if (!m || m.to !== lane) return laneX(lane);
  const k = clamp((distance - m.startD) / (m.endD - m.startD), 0, 1);
  return laneX(m.from) + (laneX(m.to) - laneX(m.from)) * k * k * (3 - 2 * k);
}

const clearByOf = (kind: ObstacleKind | null) => (kind ? OBSTACLES[kind].clearBy : null);

/** 이 줄을 지날 때 서 있을 수 있는 레인(비었거나 점프·슬라이드로 지나는 곳) */
export const standableLanes = (lanes: Lanes): Lane[] =>
  LANES.filter((l) => clearByOf(lanes[l]) !== 'none');

/** 앞줄을 어느 레인에서 지났든 '제자리(필요하면 점프·슬라이드 하나)'나 '빈 옆 레인으로 한 칸'으로 지날 수 있는지 */
export function canPass(from: readonly Lane[], lanes: Lanes): boolean {
  return from.every(
    (a) => clearByOf(lanes[a]) !== 'none' || lanes[a - 1] === null || lanes[a + 1] === null,
  );
}

/** patterns는 기본 목록 전부. 특정 패턴만 이어 달려 볼 때 좁힌다 */
export function createCourse(
  seed: string | number,
  patterns: readonly PatternDef[] = PATTERNS,
): Course {
  const rand = createRng(`flee366:${seed}`);
  const variants = patterns.flatMap((p) => [p, mirrorPattern(p)]);
  const rows: Row[] = [];
  const pickups: Pickup[] = [];
  let sec = 0;
  let lastId = '';
  let lastBugeo: Lane | undefined;
  let rowsSincePickup = 0;

  const pickPattern = (): PatternDef | undefined => {
    const days = flee366Days(sec * 1000);
    const open = variants.filter((p) => p.minDays <= days);
    const pool = open.length > 0 ? open : variants;
    const newest = Math.max(...pool.map((p) => p.minDays));
    const fresh = rand() < NEWEST_CHANCE ? pool.filter((p) => p.minDays === newest) : pool;
    const others = fresh.filter((p) => p.id !== lastId);
    const from = others.length > 0 ? others : fresh;
    return from[Math.floor(rand() * from.length)];
  };

  const placePickup = (prev: Row, row: Row) => {
    rowsSincePickup++;
    if (rowsSincePickup < PICKUP_MIN_ROWS || rand() > PICKUP_CHANCE) return;
    // 앞뒤 줄을 모두 지날 수 있는 레인에만 둔다: 줍느라 막다른 길에 들어서는 일이 없게
    const next = standableLanes(row.kinds);
    const both = standableLanes(prev.kinds).filter((l) => next.includes(l));
    const lane = lastBugeo ?? both[Math.floor(rand() * both.length)];
    if (lane === undefined || !next.includes(lane)) return;
    pickups.push({ d: (prev.d + row.d) / 2, lane, taken: false });
    rowsSincePickup = 0;
  };

  const addRow = (r: PatternRow) => {
    const row: Row = { d: distanceAt(sec), kinds: r.lanes, hit: [false, false, false] };
    const to = LANES.find((l) => r.lanes[l] === 'bike');
    if (r.bikeFrom !== undefined && to !== undefined) {
      row.moving = {
        from: r.bikeFrom,
        to,
        startD: distanceAt(sec - BIKE_GO_SEC),
        endD: distanceAt(sec - BIKE_DONE_SEC),
      };
    }
    const prev = rows[rows.length - 1];
    rows.push(row);
    if (prev) placePickup(prev, row);
    lastBugeo = r.bugeo;
  };

  const extend = () => {
    const pattern = pickPattern();
    if (!pattern) throw new Error('고를 패턴이 없습니다');
    lastId = pattern.id;
    pattern.rows.forEach((r, i) => {
      if (rows.length === 0) sec = FIRST_ROW_SEC;
      else if (i === 0) sec += restSec(sec) * (1 + REST_JITTER * rand());
      else sec += r.after ?? restSec(sec);
      addRow(r);
    });
  };

  return {
    rows,
    pickups,
    ensure(d) {
      while ((rows[rows.length - 1]?.d ?? -1) < d) extend();
    },
  };
}
