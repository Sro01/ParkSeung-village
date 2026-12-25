import {
  firstSnowTarget,
  flightEnd,
  snowballAt,
  snowObstacles,
  type FlightEnd,
  type SnowballPath,
  type SnowTarget,
} from '@psv/game-core';
import {
  CHANNEL_CAPACITY,
  SNOWBALL_MAX,
  SNOWBALL_REFILL_MS,
  type MapDef,
  type ServerMessages,
  type Vec2,
} from '@psv/shared';
import { IcosahedronGeometry, InstancedMesh, Matrix4, MeshLambertMaterial } from 'three';
import type { SnowPuffs } from './snowPuffs';

// 가장 높이 던진 것이 비탈 아래에 떨어질 때까지보다 길게 잡는다
const LONGEST_FLIGHT_MS = 2_200;
// 방 안 모두가 쥔 것을 한꺼번에 던지고 채워지는 대로 또 던져도 다 담긴다
const CAPACITY =
  CHANNEL_CAPACITY * (SNOWBALL_MAX + Math.ceil(LONGEST_FLIGHT_MS / SNOWBALL_REFILL_MS));
const RADIUS = 0.13;
const TRAIL_MS = 45;
// 서버가 받지 않은 던지기(끊김 등)를 잊는 시간
const UNCLAIMED_MS = 1500;
// 끝난 지 이보다 오래된 것은 조용히 뺀다. 가린 탭은 화면이 멈춘 채 던지기만 받아, 돌아온 순간 한꺼번에 터진다
const STALE_MS = 150;

interface Ball {
  /** 서버가 붙인 번호. 내가 던지고 아직 답을 못 받았으면 null */
  id: number | null;
  path: SnowballPath;
  startedAt: number;
  end: FlightEnd;
  /** 내가 던진 것: 서버 답보다 먼저 화면의 몸에서 터뜨린다 */
  mine: boolean;
  checkedSec: number;
  /** 내 것이 서버 번호를 받기 전에 터졌다. 짝지을 때까지만 남겨 둔다(번호가 있으면 터질 때 바로 뺀다) */
  burst: boolean;
  trailMs: number;
}

export interface Snowballs {
  readonly mesh: InstancedMesh;
  /** 이 길로 던지면 sec초 동안 벽·소품에 막히지 않는지 */
  reaches(body: Vec2, path: SnowballPath, sec: number): boolean;
  /** 내 손에서 바로 나간다 */
  throwMine(body: Vec2, path: SnowballPath, nowMs: number): void;
  /** 서버가 알린 던지기. mine이면 이미 날아가는 내 것과 짝짓는다 */
  thrown(msg: ServerMessages['snowThrown'], mine: boolean, nowMs: number): void;
  hit(msg: ServerMessages['snowHit']): void;
  /** targets = 내 눈덩이가 맞을 수 있는 화면의 몸(나 빼고) */
  update(dtMs: number, nowMs: number, targets: readonly SnowTarget[]): void;
  dispose(): void;
}

/** 날아가는 눈덩이. 모두 드로우콜 하나로 그린다. onBurst = 화면에서 터진 곳(소리) */
export function createSnowballs(
  map: MapDef,
  puffs: SnowPuffs,
  onBurst: (at: Vec2) => void,
): Snowballs {
  const obstacles = snowObstacles(map);
  const material = new MeshLambertMaterial({ color: 0xffffff, emissive: 0x7c90b8 });
  const mesh = new InstancedMesh(new IcosahedronGeometry(RADIUS, 1), material, CAPACITY);
  mesh.name = 'Snowballs';
  mesh.frustumCulled = false;
  mesh.visible = false;
  const m = new Matrix4();
  const at = { x: 0, y: 0, z: 0 };
  let balls: Ball[] = [];

  const sinceEnd = (b: Ball, nowMs: number) => nowMs - b.startedAt - b.end.t * 1000;
  /** 아직 날거나, 막 끝나 터질 차례거나, 서버 번호를 기다리는 내 것 */
  const alive = (b: Ball, nowMs: number) =>
    sinceEnd(b, nowMs) <= (b.id === null ? UNCLAIMED_MS : STALE_MS);

  const launch = (ball: Omit<Ball, 'checkedSec' | 'burst' | 'trailMs'>) => {
    // 가린 동안에는 update가 오지 않으니 여기서도 비운다
    balls = balls.filter((b) => alive(b, ball.startedAt));
    balls.push({ ...ball, checkedSec: 0, burst: false, trailMs: 0 });
    if (balls.length > CAPACITY) balls.shift();
  };

  const burst = (p: { x: number; y: number; z: number }) => {
    puffs.burst(p.x, p.y, p.z, 14, 2.6, 0.06);
    onBurst(p);
  };

  const turnGap = (a: SnowballPath, b: SnowballPath) =>
    (a.vx - b.vx) ** 2 + (a.vy - b.vy) ** 2 + (a.vz - b.vz) ** 2;

  return {
    mesh,
    reaches: (body, path, sec) => flightEnd(map, obstacles, body, path).t >= sec,
    throwMine(body, path, startedAt) {
      const end = flightEnd(map, obstacles, body, path);
      launch({ id: null, path, startedAt, end, mine: true });
    },
    thrown({ id, from: _, ...path }, mine, nowMs) {
      if (mine) {
        let match: Ball | null = null;
        for (const ball of balls)
          if (
            ball.mine &&
            ball.id === null &&
            (!match || turnGap(ball.path, path) < turnGap(match.path, path))
          )
            match = ball;
        if (match) {
          match.id = id;
          if (match.burst) balls = balls.filter((b) => b !== match);
          return;
        }
      }
      // 던진 자리에서 손까지는 서버가 이미 봤으니 손에서부터만 막히는 곳을 찾는다
      launch({
        id,
        path,
        startedAt: nowMs,
        end: flightEnd(map, obstacles, path, path),
        mine: false,
      });
    },
    hit({ id, x, y, z }) {
      const ball = balls.find((b) => b.id === id);
      if (!ball) return;
      balls = balls.filter((b) => b !== ball);
      burst({ x, y, z });
    },
    update(dtMs, nowMs, targets) {
      if (balls.length === 0) {
        mesh.visible = false;
        return;
      }
      let n = 0;
      balls = balls.filter((b) => alive(b, nowMs));
      for (const ball of balls) {
        const flown = (nowMs - ball.startedAt) / 1000;
        if (sinceEnd(ball, nowMs) > STALE_MS) ball.burst = true;
        if (!ball.burst) {
          const until = Math.min(flown, ball.end.t);
          const body = ball.mine
            ? firstSnowTarget(ball.path, ball.checkedSec, until, targets)
            : null;
          ball.checkedSec = until;
          if (body || flown >= ball.end.t) {
            ball.burst = true;
            burst(body?.at ?? ball.end.at);
          }
        }
        if (ball.burst) continue;
        snowballAt(ball.path, flown, at);
        mesh.setMatrixAt(n++, m.makeTranslation(at.x, at.y, at.z));
        ball.trailMs += dtMs;
        if (ball.trailMs >= TRAIL_MS) {
          ball.trailMs = 0;
          puffs.burst(at.x, at.y, at.z, 1, 0.25, 0.05);
        }
      }
      // 번호를 받은 것은 짝지을 일이 없다
      balls = balls.filter((b) => !b.burst || b.id === null);
      mesh.count = n;
      mesh.visible = n > 0;
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      balls = [];
      mesh.geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
