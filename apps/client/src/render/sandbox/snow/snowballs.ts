import {
  flightEnd,
  snowballAt,
  snowTargetHit,
  type FlightEnd,
  type SnowballPath,
  type SnowObstacle,
  type SnowTarget,
} from '@psv/game-core';
import {
  CHANNEL_CAPACITY,
  SNOWBALL_MAX,
  SNOWBALL_REFILL_MS,
  groundHeight,
  type MapDef,
  type ServerMessages,
  type Vec2,
} from '@psv/shared';
import {
  Color,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  Quaternion,
  Vector3,
} from 'three';
import { NO_SHADOW_OPACITY } from '../noShadow';
import type { SnowMarks, Tint } from './snowMarks';
import type { SnowPuffs } from './snowPuffs';

// 가장 높이 던진 것이 비탈 아래에 떨어질 때까지보다 길게 잡는다
const LONGEST_FLIGHT_MS = 2_200;
// 방 안 모두가 쥔 것을 한꺼번에 던지고 채워지는 대로 또 던져도 다 담긴다
const CAPACITY =
  CHANNEL_CAPACITY * (SNOWBALL_MAX + Math.ceil(LONGEST_FLIGHT_MS / SNOWBALL_REFILL_MS));
// 보이는 크기다. 판정은 점으로 한다
const RADIUS = 0.19;
/** 눈덩이 하나를 그리는 알 수: 앞머리와 뒤따르며 작아지는 꼬리 */
export const BALL_PARTS = 14;
// 꼬리 알 사이의 시간(초). 서로 겹쳐 한 줄기로 보이고 끝까지 약 2m다
const TAIL_SEC = 0.011;
const TRAIL_MS = 90;
// 날아오는 것이 눈밭에 묻히지 않게 남의 것은 조금 따뜻한 흰색으로 그린다
const MINE_COLOR = new Color(0xe6efff);
const THEIR_COLOR = new Color(0xffd9a8);
const SHADOW: Tint = [0.04, 0.07, 0.2];
// 1인칭에서 내 손을 막 떠난 것은 화면을 덮는다. 눈에서 이 거리(m)에 이를 때까지 작게 그린다
const FULL_SIZE_M = 3;
// 서버가 받지 않은 던지기(끊김 등)를 잊는 시간
const UNCLAIMED_MS = 1500;
// 끝난 지 이보다 오래된 것은 조용히 뺀다. 가린 탭은 화면이 멈춘 채 던지기만 받아, 돌아온 순간 한꺼번에 터진다
const STALE_MS = 150;

interface Ball {
  /** 이 자리를 쓰는 중 */
  used: boolean;
  /** 서버가 붙인 번호. 내가 던지고 아직 답을 못 받았으면 null */
  id: number | null;
  readonly path: SnowballPath;
  startedAt: number;
  readonly end: FlightEnd;
  /** 내가 던진 것: 서버 답보다 먼저 화면의 몸에서 터뜨린다 */
  mine: boolean;
  checkedSec: number;
  /** 내 것이 서버 번호를 받기 전에 터졌다. 짝지을 때까지만 남겨 둔다(번호가 있으면 터질 때 바로 뺀다) */
  burst: boolean;
  trailMs: number;
}

const emptyBall = (): Ball => ({
  used: false,
  id: null,
  path: { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 },
  startedAt: 0,
  end: { t: 0, at: { x: 0, y: 0, z: 0 } },
  mine: false,
  checkedSec: 0,
  burst: false,
  trailMs: 0,
});

export interface Snowballs {
  readonly mesh: InstancedMesh;
  /** 내 손에서 바로 나간다 */
  throwMine(body: Vec2, path: SnowballPath, nowMs: number): void;
  /** 서버가 알린 던지기. mine이면 이미 날아가는 내 것과 짝짓는다 */
  thrown(msg: ServerMessages['snowThrown'], mine: boolean, nowMs: number): void;
  hit(msg: ServerMessages['snowHit']): void;
  /** targets = 내 눈덩이가 맞을 수 있는 화면의 몸(나 빼고), eye = 1인칭으로 보는 눈 */
  update(
    dtMs: number,
    nowMs: number,
    targets: readonly SnowTarget[],
    eye?: { x: number; y: number; z: number } | null,
  ): void;
  /** 날아가는 것 바로 아래 땅의 그림자. 어디쯤 날아오는지 가늠하게 한다 */
  drawShadows(marks: SnowMarks): void;
  dispose(): void;
}

/** 날아가는 눈덩이. 모두 드로우콜 하나로 그린다. onBurst = 화면에서 터진 곳(소리) */
export function createSnowballs(
  map: MapDef,
  obstacles: readonly SnowObstacle[],
  puffs: SnowPuffs,
  onBurst: (at: Vec2) => void,
): Snowballs {
  const material = new MeshLambertMaterial({
    color: 0xffffff,
    emissive: 0x8492b4,
    opacity: NO_SHADOW_OPACITY,
  });
  const mesh = new InstancedMesh(
    new IcosahedronGeometry(RADIUS, 1),
    material,
    CAPACITY * BALL_PARTS,
  );
  mesh.name = 'Snowballs';
  mesh.frustumCulled = false;
  mesh.visible = false;
  // 처음 그리기 전에 색 버퍼가 있어야 셰이더가 색을 읽는다
  mesh.setColorAt(0, MINE_COLOR);
  const m = new Matrix4();
  const p = new Vector3();
  const q = new Quaternion();
  const scale = new Vector3();
  const at = { x: 0, y: 0, z: 0 };
  // 던질 때마다 객체를 만들지 않고 이 자리들을 돌려쓴다
  const balls = Array.from({ length: CAPACITY }, emptyBall);
  let nowAt = 0;

  const sinceEnd = (b: Ball, nowMs: number) => nowMs - b.startedAt - b.end.t * 1000;
  /** 아직 날거나, 막 끝나 터질 차례거나, 서버 번호를 기다리는 내 것이 아니면 자리를 비운다 */
  const sweep = (nowMs: number) => {
    for (const b of balls)
      if (b.used && sinceEnd(b, nowMs) > (b.id === null ? UNCLAIMED_MS : STALE_MS)) b.used = false;
  };

  const launch = (
    id: number | null,
    path: SnowballPath,
    body: Vec2,
    startedAt: number,
    mine: boolean,
  ) => {
    // 가린 동안에는 update가 오지 않으니 여기서도 비운다
    sweep(startedAt);
    let slot: Ball | null = null;
    for (const b of balls) {
      if (!b.used) {
        slot = b;
        break;
      }
      // 다 찼으면 가장 오래된 것을 고쳐 쓴다
      if (!slot || b.startedAt < slot.startedAt) slot = b;
    }
    if (!slot) return;
    slot.used = true;
    slot.id = id;
    slot.path.x = path.x;
    slot.path.y = path.y;
    slot.path.z = path.z;
    slot.path.vx = path.vx;
    slot.path.vy = path.vy;
    slot.path.vz = path.vz;
    slot.startedAt = startedAt;
    flightEnd(map, obstacles, body, slot.path, slot.end);
    slot.mine = mine;
    slot.checkedSec = 0;
    slot.burst = false;
    slot.trailMs = 0;
  };

  const burst = (x: number, y: number, z: number) => {
    puffs.burst(x, y, z, 14, 2.6, 0.06);
    onBurst({ x, z });
  };

  const turnGap = (a: SnowballPath, b: SnowballPath) =>
    (a.vx - b.vx) ** 2 + (a.vy - b.vy) ** 2 + (a.vz - b.vz) ** 2;

  return {
    mesh,
    throwMine: (body, path, startedAt) => launch(null, path, body, startedAt, true),
    thrown(msg, mine, nowMs) {
      if (mine) {
        let match: Ball | null = null;
        for (const ball of balls)
          if (
            ball.used &&
            ball.mine &&
            ball.id === null &&
            (!match || turnGap(ball.path, msg) < turnGap(match.path, msg))
          )
            match = ball;
        if (match) {
          match.id = msg.id;
          if (match.burst) match.used = false;
          return;
        }
      }
      // 던진 자리에서 손까지는 서버가 이미 봤으니 손에서부터만 막히는 곳을 찾는다
      launch(msg.id, msg, msg, nowMs, false);
    },
    hit({ id, x, y, z }) {
      for (const b of balls) {
        if (!b.used || b.id !== id) continue;
        b.used = false;
        burst(x, y, z);
        return;
      }
    },
    update(dtMs, nowMs, targets, eye = null) {
      nowAt = nowMs;
      sweep(nowMs);
      let n = 0;
      for (const ball of balls) {
        if (!ball.used) continue;
        const flown = (nowMs - ball.startedAt) / 1000;
        if (sinceEnd(ball, nowMs) > STALE_MS) ball.burst = true;
        if (!ball.burst) {
          const until = Math.min(flown, ball.end.t);
          const body = ball.mine
            ? snowTargetHit(ball.path, ball.checkedSec, until, targets, at)
            : null;
          ball.checkedSec = until;
          if (body || flown >= ball.end.t) {
            ball.burst = true;
            const spot = body ? at : ball.end.at;
            burst(spot.x, spot.y, spot.z);
          }
        }
        if (ball.burst) {
          // 번호를 받은 것은 짝지을 일이 없다
          if (ball.id !== null) ball.used = false;
          continue;
        }
        const color = ball.mine ? MINE_COLOR : THEIR_COLOR;
        // 꼬리 끝부터 그려 마지막에 남는 at이 앞머리다
        for (let k = BALL_PARTS - 1; k >= 0; k--) {
          snowballAt(ball.path, Math.max(0, flown - k * TAIL_SEC), at);
          p.set(at.x, at.y, at.z);
          const near = eye && ball.mine ? Math.min(1, p.distanceTo(eye) / FULL_SIZE_M) : 1;
          scale.setScalar(near * (k === 0 ? 1 : 0.8 * (1 - k / BALL_PARTS)));
          mesh.setMatrixAt(n, m.compose(p, q, scale));
          mesh.setColorAt(n++, color);
        }
        ball.trailMs += dtMs;
        if (ball.trailMs >= TRAIL_MS) {
          ball.trailMs = 0;
          puffs.burst(at.x, at.y, at.z, 1, 0.25, 0.05);
        }
      }
      mesh.count = n;
      mesh.visible = n > 0;
      if (n === 0) return;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
    drawShadows(marks) {
      for (const ball of balls) {
        if (!ball.used || ball.burst) continue;
        snowballAt(ball.path, (nowAt - ball.startedAt) / 1000, at);
        marks.flat(at.x, groundHeight(map, at), at.z, 0.3, 0, SHADOW, 0.4);
      }
    },
    dispose() {
      mesh.geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
