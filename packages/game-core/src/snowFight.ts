import {
  cellOf,
  groundHeight,
  PROP_FOOTPRINTS,
  SNOW_FREEZE_MS,
  SNOW_HIT_WINDOW_MS,
  SNOW_HITS_TO_FREEZE,
  SNOW_IMMUNE_MS,
  type MapDef,
  type Vec2,
} from '@psv/shared';
import type { Cells } from './homeCells';
import { propArea } from './seats';
import { snowballAt, type SnowballPath } from './snow';

/** 눈덩이가 맞는 사람 몸(원기둥)의 반지름과 키(m) */
export const SNOW_BODY_RADIUS = 0.45;
export const SNOW_BODY_HEIGHT = 1.8;
// 이만큼(초)의 길은 직선으로 본다. 포물선과의 차이는 4mm 안쪽이다
const STEP_SEC = 0.05;

export interface Point3 {
  x: number;
  y: number;
  z: number;
}

/** 눈덩이를 막는 상자(소품·벽) */
export interface SnowObstacle extends Cells {
  y0: number;
  y1: number;
}

/** 세워 둔 원기둥(사람, 눈사람의 한 단) */
export interface SnowTarget extends Vec2 {
  r: number;
  y0: number;
  y1: number;
}

type Range = readonly [number, number];
const NEVER: Range = [1, 0];

/** 선분(0~1)에서 한 축의 값이 lo~hi 안에 있는 구간 */
function within(from: number, to: number, lo: number, hi: number): Range {
  const d = to - from;
  // 칸 경계를 따라 곧게 던져도 이웃한 벽 사이로 새지 않게, 경계는 cellOf처럼 뒤 칸의 것이다
  if (d === 0) return from >= lo && from < hi ? [0, 1] : NEVER;
  const a = (lo - from) / d;
  const b = (hi - from) / d;
  return a < b ? [a, b] : [b, a];
}

/** 모든 구간이 겹치기 시작하는 곳(0~1). 스치기만 하면 null */
function firstOverlap(...ranges: readonly Range[]): number | null {
  const start = Math.max(0, ...ranges.map((r) => r[0]));
  const end = Math.min(1, ...ranges.map((r) => r[1]));
  return start < end ? start : null;
}

function hitObstacle(a: Point3, b: Point3, o: SnowObstacle): number | null {
  // 던질 때마다 맵의 소품 수백 개를 훑으니 멀리 있는 것은 먼저 거른다
  if (Math.max(a.x, b.x) < o.x0 || Math.min(a.x, b.x) > o.x1) return null;
  if (Math.max(a.z, b.z) < o.z0 || Math.min(a.z, b.z) > o.z1) return null;
  return firstOverlap(
    within(a.x, b.x, o.x0, o.x1),
    within(a.z, b.z, o.z0, o.z1),
    within(a.y, b.y, o.y0, o.y1),
  );
}

function hitTarget(a: Point3, b: Point3, t: SnowTarget): number | null {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const ox = a.x - t.x;
  const oz = a.z - t.z;
  const qa = dx * dx + dz * dz;
  const qb = ox * dx + oz * dz;
  const root = qb * qb - qa * (ox * ox + oz * oz - t.r * t.r);
  if (qa === 0 || root <= 0) return null;
  const half = Math.sqrt(root);
  return firstOverlap([(-qb - half) / qa, (-qb + half) / qa], within(a.y, b.y, t.y0, t.y1));
}

/** 맵에서 눈덩이를 막는 것들. 맵은 바뀌지 않으므로 한 번 만들어 들고 쓴다 */
export function snowObstacles(map: MapDef): SnowObstacle[] {
  const props = map.props.map((prop) => {
    const { h, walkable } = PROP_FOOTPRINTS[prop.kind];
    const y0 = groundHeight(map, prop.at);
    return { ...propArea(prop), y0, y1: y0 + h, walkable };
  });
  const s = map.cellSize;
  const walls: SnowObstacle[] = [];
  // 가장자리 칸은 맵 밖과 같게 두고, 소품 없이 막힌 안쪽 칸은 통과형 소품의 기둥이거나 벽이다
  for (let cz = 1; cz < map.depthCells - 1; cz++)
    for (let cx = 1; cx < map.widthCells - 1; cx++) {
      if (map.blocked[cz]?.[cx] === '.') continue;
      const cell = { x0: cx * s, z0: cz * s, x1: (cx + 1) * s, z1: (cz + 1) * s };
      const over = props.filter(
        (p) => p.x0 < cell.x1 && cell.x0 < p.x1 && p.z0 < cell.z1 && cell.z0 < p.z1,
      );
      if (over.some((p) => !p.walkable)) continue;
      const top = over.length > 0 ? Math.max(...over.map((p) => p.y1)) : Infinity;
      walls.push({ ...cell, y0: -Infinity, y1: top });
    }
  return [...props.filter((p) => !p.walkable).map(({ walkable: _, ...box }) => box), ...walls];
}

export interface FlightEnd {
  /** 던진 지 몇 초 뒤에 */
  t: number;
  at: Point3;
}

/**
 * 사람과 눈사람이 없을 때 눈덩이가 터지는 곳: 소품·벽·바닥·맵 가장자리.
 * 몸(body)과 손 사이에 벽이 있으면 t = 0이다(벽에 붙어 서서 너머로 던지지 못한다)
 */
export function flightEnd(
  map: MapDef,
  obstacles: readonly SnowObstacle[],
  body: Vec2,
  path: SnowballPath,
): FlightEnd {
  const blockedAt = (a: Point3, b: Point3): number | null => {
    let first: number | null = null;
    for (const o of obstacles) {
      const s = hitObstacle(a, b, o);
      if (s !== null && (first === null || s < first)) first = s;
    }
    return first;
  };
  const mix = (a: Point3, b: Point3, s: number): Point3 => ({
    x: a.x + (b.x - a.x) * s,
    y: a.y + (b.y - a.y) * s,
    z: a.z + (b.z - a.z) * s,
  });

  const hand = { x: path.x, y: path.y, z: path.z };
  const shoulder = { ...body, y: path.y };
  const arm = blockedAt(shoulder, hand);
  if (arm !== null) return { t: 0, at: mix(shoulder, hand, arm) };

  let a: Point3 = hand;
  for (let step = 1; ; step++) {
    const t = step * STEP_SEC;
    const b = snowballAt(path, t, { x: 0, y: 0, z: 0 });
    const ground = groundHeight(map, b);
    const stops = [blockedAt(a, b)];
    if (b.y <= ground) stops.push(a.y <= ground ? 0 : (a.y - ground) / (a.y - b.y));
    const { cx, cz } = cellOf(map, b);
    if (cx < 0 || cz < 0 || cx >= map.widthCells || cz >= map.depthCells) stops.push(1);
    const first = Math.min(...stops.filter((s) => s !== null));
    if (first <= 1) return { t: t - STEP_SEC + first * STEP_SEC, at: mix(a, b, first) };
    a = b;
  }
}

/** 던진 지 t0~t1초 사이에 처음 맞는 대상 */
export function firstSnowTarget<T extends SnowTarget>(
  path: SnowballPath,
  t0: number,
  t1: number,
  targets: readonly T[],
): { target: T; at: Point3 } | null {
  for (let from = t0; from < t1; from += STEP_SEC) {
    const to = Math.min(t1, from + STEP_SEC);
    const a = snowballAt(path, from, { x: 0, y: 0, z: 0 });
    const b = snowballAt(path, to, { x: 0, y: 0, z: 0 });
    let best: { target: T; s: number } | null = null;
    for (const target of targets) {
      const s = hitTarget(a, b, target);
      if (s !== null && (best === null || s < best.s)) best = { target, s };
    }
    if (best) {
      const t = from + (to - from) * best.s;
      return { target: best.target, at: snowballAt(path, t, { x: 0, y: 0, z: 0 }) };
    }
  }
  return null;
}

/** 따뜻한 자리(모닥불 둘레) 안인지 */
export function isWarm(map: MapDef, p: Vec2): boolean {
  return (map.snow?.warm ?? []).some(({ at, radius }) => distance(at, p) <= radius);
}

const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);

/** 눈을 맞은 몸. 맞은 적이 없으면 `DRY_BODY` */
export interface SnowBody {
  /** 아직 녹지 않은 눈을 맞은 시각들(오래된 것부터) */
  hits: readonly number[];
  /** 눈사람에서 풀리는 시각 */
  frozenUntil: number;
}

export const DRY_BODY: SnowBody = { hits: [], frozenUntil: -Infinity };

export const isFrozen = (body: SnowBody, nowMs: number) => nowMs < body.frozenUntil;

/** 시간이 지난 눈을 턴 몸 */
export function settleBody(body: SnowBody, nowMs: number): SnowBody {
  const hits = body.hits.filter((at) => nowMs - at < SNOW_HIT_WINDOW_MS);
  return hits.length === body.hits.length ? body : { ...body, hits };
}

/** 몸에 쌓인 눈(0~SNOW_HITS_TO_FREEZE) */
export function snowOn(body: SnowBody, nowMs: number): number {
  return isFrozen(body, nowMs) ? SNOW_HITS_TO_FREEZE : settleBody(body, nowMs).hits.length;
}

/** 따뜻한 자리에 들어가 눈이 녹은 몸 */
export const dryBody = (body: SnowBody): SnowBody => ({ ...body, hits: [] });

/** 한 방 맞은 몸. 얼어 있거나 막 풀려 맞지 않는 중이면 null */
export function hitBody(body: SnowBody, nowMs: number): SnowBody | null {
  if (nowMs < body.frozenUntil + SNOW_IMMUNE_MS) return null;
  const hits = [...settleBody(body, nowMs).hits, nowMs];
  if (hits.length < SNOW_HITS_TO_FREEZE) return { ...body, hits };
  return { hits: [], frozenUntil: nowMs + SNOW_FREEZE_MS };
}

/** 저절로 바뀌는(녹거나 풀리는) 다음 시각. 없으면 null */
export function nextBodyChange(body: SnowBody, nowMs: number): number | null {
  if (isFrozen(body, nowMs)) return body.frozenUntil;
  const oldest = settleBody(body, nowMs).hits[0];
  return oldest === undefined ? null : oldest + SNOW_HIT_WINDOW_MS;
}
