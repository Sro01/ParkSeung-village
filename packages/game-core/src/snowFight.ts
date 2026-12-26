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
// 뛰면 다리를 접어 발끝이 몸보다 더 올라간다(뜬 높이에 대한 비율). 보이는 것보다 조금 후해서 스친 것은 피한 것이다
const JUMP_TUCK = 0.5;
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

/** 땅(ground)에서 height만큼 뜬 사람의 몸 */
export function standBody(body: SnowTarget, ground: number, height: number): void {
  body.y0 = ground + height * (1 + JUMP_TUCK);
  body.y1 = ground + height + SNOW_BODY_HEIGHT;
}

// 조준선이 매 프레임 같은 판정을 하므로 객체를 만들지 않고 여기에 좁혀 간다: 선분(0~1)에서 겹치는 구간
let start = 0;
let end = 1;

/** 구간을 한 축의 값이 lo~hi 안에 있는 곳으로 좁힌다. 남는 곳이 없으면 false */
function clip(from: number, to: number, lo: number, hi: number): boolean {
  const d = to - from;
  // 칸 경계를 따라 곧게 던져도 이웃한 벽 사이로 새지 않게, 경계는 cellOf처럼 뒤 칸의 것이다
  if (d === 0) return from >= lo && from < hi && start < end;
  const a = (lo - from) / d;
  const b = (hi - from) / d;
  start = Math.max(start, Math.min(a, b));
  end = Math.min(end, Math.max(a, b));
  return start < end;
}

/** 선분에서 처음 부딪히는 곳(0~1). 스치기만 하면 null */
function hitObstacle(a: Point3, b: Point3, o: SnowObstacle): number | null {
  // 던질 때마다 맵의 소품 수백 개를 훑으니 멀리 있는 것은 먼저 거른다
  if (Math.max(a.x, b.x) < o.x0 || Math.min(a.x, b.x) > o.x1) return null;
  if (Math.max(a.z, b.z) < o.z0 || Math.min(a.z, b.z) > o.z1) return null;
  start = 0;
  end = 1;
  return clip(a.x, b.x, o.x0, o.x1) && clip(a.z, b.z, o.z0, o.z1) && clip(a.y, b.y, o.y0, o.y1)
    ? start
    : null;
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
  start = Math.max(0, (-qb - half) / qa);
  end = Math.min(1, (-qb + half) / qa);
  return clip(a.y, b.y, t.y0, t.y1) ? start : null;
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

const segA: Point3 = { x: 0, y: 0, z: 0 };
const segB: Point3 = { x: 0, y: 0, z: 0 };

function firstObstacle(obstacles: readonly SnowObstacle[], a: Point3, b: Point3): number {
  let first = Infinity;
  for (const o of obstacles) {
    const s = hitObstacle(a, b, o);
    if (s !== null && s < first) first = s;
  }
  return first;
}

function mix(a: Point3, b: Point3, s: number, out: Point3): void {
  out.x = a.x + (b.x - a.x) * s;
  out.y = a.y + (b.y - a.y) * s;
  out.z = a.z + (b.z - a.z) * s;
}

/**
 * 사람과 눈사람이 없을 때 눈덩이가 터지는 곳(소품·벽·바닥·맵 가장자리)을 out에 쓴다.
 * 몸(body)과 손 사이에 벽이 있으면 t = 0이다(벽에 붙어 서서 너머로 던지지 못한다)
 */
export function flightEnd(
  map: MapDef,
  obstacles: readonly SnowObstacle[],
  body: Vec2,
  path: SnowballPath,
  out: FlightEnd = { t: 0, at: { x: 0, y: 0, z: 0 } },
): FlightEnd {
  segA.x = body.x;
  segA.y = path.y;
  segA.z = body.z;
  snowballAt(path, 0, segB);
  const arm = firstObstacle(obstacles, segA, segB);
  if (arm <= 1) {
    out.t = 0;
    mix(segA, segB, arm, out.at);
    return out;
  }
  for (let step = 1; ; step++) {
    const t = step * STEP_SEC;
    snowballAt(path, t - STEP_SEC, segA);
    snowballAt(path, t, segB);
    let first = firstObstacle(obstacles, segA, segB);
    const ground = groundHeight(map, segB);
    if (segB.y <= ground)
      first = Math.min(first, segA.y <= ground ? 0 : (segA.y - ground) / (segA.y - segB.y));
    const { cx, cz } = cellOf(map, segB);
    if (cx < 0 || cz < 0 || cx >= map.widthCells || cz >= map.depthCells)
      first = Math.min(first, 1);
    if (first > 1) continue;
    out.t = t - STEP_SEC + first * STEP_SEC;
    mix(segA, segB, first, out.at);
    return out;
  }
}

/** 던진 지 t0~t1초 사이에 처음 맞는 대상. 맞은 곳은 at에 쓴다 */
export function snowTargetHit<T extends SnowTarget>(
  path: SnowballPath,
  t0: number,
  t1: number,
  targets: readonly T[],
  at: Point3,
): T | null {
  for (let from = t0; from < t1; from += STEP_SEC) {
    const to = Math.min(t1, from + STEP_SEC);
    snowballAt(path, from, segA);
    snowballAt(path, to, segB);
    let best: T | null = null;
    let bestS = Infinity;
    for (const target of targets) {
      const s = hitTarget(segA, segB, target);
      if (s === null || s >= bestS) continue;
      best = target;
      bestS = s;
    }
    if (!best) continue;
    snowballAt(path, from + (to - from) * bestS, at);
    return best;
  }
  return null;
}

/** 눈에서 곧게 본 끝 */
export interface Sight {
  /** 볼 수 있는 거리 안에 무언가 있다 */
  found: boolean;
  at: Point3;
  /** 본 것이 몸(사람·눈사람)이면 그 몸, 소품·벽·땅이면 null */
  body: SnowTarget | null;
}

// 비탈에서도 땅에 닿는 곳을 이만큼(m)씩 나눠 찾는다
const SIGHT_STEP_M = 1;
const farEnd: Point3 = { x: 0, y: 0, z: 0 };

/** eye에서 dir(길이 1)로 range m 안에 처음 보이는 곳을 out에 쓴다. 눈덩이가 부딪히는 것과 같은 모양을 본다 */
export function sightHit(
  map: MapDef,
  obstacles: readonly SnowObstacle[],
  bodies: readonly SnowTarget[],
  eye: Point3,
  dir: Point3,
  range: number,
  out: Sight,
): Sight {
  farEnd.x = eye.x + dir.x * range;
  farEnd.y = eye.y + dir.y * range;
  farEnd.z = eye.z + dir.z * range;
  let first = firstObstacle(obstacles, eye, farEnd);
  out.body = null;
  for (const body of bodies) {
    const s = hitTarget(eye, farEnd, body);
    // 0이면 내가 그 몸과 겹쳐 서 있는 것이라 너머를 본다
    if (s === null || s === 0 || s >= first) continue;
    first = s;
    out.body = body;
  }
  for (let d = 0; d < Math.min(first, 1) * range; d += SIGHT_STEP_M) {
    const next = Math.min(range, d + SIGHT_STEP_M);
    mix(eye, farEnd, d / range, segA);
    mix(eye, farEnd, next / range, segB);
    const above = segA.y - groundHeight(map, segA);
    const below = segB.y - groundHeight(map, segB);
    if (below > 0 || above <= below) continue;
    const s = (d + (next - d) * Math.max(0, above / (above - below))) / range;
    if (s < first) {
      first = s;
      out.body = null;
    }
    break;
  }
  out.found = first <= 1;
  mix(eye, farEnd, Math.min(first, 1), out.at);
  return out;
}

/** 던진 지 t0~t1초 사이에 처음 맞는 대상과 맞은 곳 */
export function firstSnowTarget<T extends SnowTarget>(
  path: SnowballPath,
  t0: number,
  t1: number,
  targets: readonly T[],
): { target: T; at: Point3 } | null {
  const at = { x: 0, y: 0, z: 0 };
  const target = snowTargetHit(path, t0, t1, targets, at);
  return target && { target, at };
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
