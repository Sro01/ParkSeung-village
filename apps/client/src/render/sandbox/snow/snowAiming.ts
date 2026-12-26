import {
  aimSnowball,
  dragLift,
  flightEnd,
  snowballAt,
  snowTargetHit,
  throwPath,
  type AimTarget,
  type SnowballPath,
  type SnowObstacle,
  type SnowTarget,
} from '@psv/game-core';
import { groundHeight, type MapDef } from '@psv/shared';
import { createLookAim, drawCrosshair, type Look } from './lookAim';
import type { SnowMarks, Tint } from './snowMarks';
import type { SnowDrag } from './snowRules';

const WARM: Tint = [1, 0.9, 0.68];
const HIT: Tint = [1, 0.62, 0.42];
const IDLE: Tint = [0.72, 0.8, 0.95];
const RING_RADIUS = 0.75;
const RING_TAU_MS = 90;
// 벽을 훑는 셈이라 프레임마다 하지 않는다. 눈에는 바로 바뀌는 것으로 보인다
const PICK_EVERY_MS = 80;
// 점선: 날아가는 시간으로 고르게 놓는다(약 0.4m 간격)
const DOT_SEC = 0.027;
const DOT_RADIUS = 0.1;
// 길 바로 아래 땅에도 옅은 점을 찍어 방향과 거리를 가늠하게 한다
const TRACE_RADIUS = 0.12;
// 1인칭에서 눈앞의 점은 화면을 덮는다. 이보다 가까운 것은 빼고, 이 거리까지 점점 키운다(m)
const DOT_NEAR_M = 1.2;
const DOT_FULL_M = 7;

export interface AimScene {
  /** 선 자리와 발 높이(뛰면 뜬 높이까지) */
  from: { x: number; y: number; z: number };
  /** 카메라 앞쪽 방향 */
  ahead: number;
  /** 겨눌 수 있는 사람 */
  people: readonly (AimTarget & SnowTarget)[];
  /** 눈덩이가 맞을 수 있는 모든 몸(사람과 눈사람) */
  bodies: readonly SnowTarget[];
  /** 사람 앞을 가리는 눈사람 */
  snowmen: readonly SnowTarget[];
  /** 눈을 던질 수 있는 처지(굴리거나 따뜻한 자리면 아니다) */
  able: boolean;
  /** 지금 떼거나 누르면 던져진다 */
  ready: boolean;
  /** 1인칭으로 보고 있으면 그 눈. 이때는 화면 가운데의 조준점을 겨눈다 */
  look: Look | null;
}

export interface Shot {
  ry: number;
  lift: number;
}

export interface SnowAiming {
  /** 끌어서 겨누는 중인 방향. 겨누지 않거나 1인칭이면 null */
  readonly facing: number | null;
  /** 던지기 버튼을 누른 채 끄는 중 */
  readonly dragging: boolean;
  /** 끌어서 겨눈다. null은 버튼 가운데로 되돌려 놓아, 지금 떼면 취소되는 상태 */
  drag(drag: SnowDrag | null): void;
  /** 끌기를 끝낸다. 겨눈 대로 던질 것이면 그 방향과 올림 */
  release(): Shot | null;
  cancel(): void;
  /** 톡 눌러 던지는 방향과 올림. 고리가 그려진 사람을 겨눈다 */
  auto(): Shot;
  update(dtMs: number, scene: AimScene): void;
  draw(marks: SnowMarks): void;
}

/** 눈덩이를 어디로 던질지 정하고, 던지기 전에 보여 준다. 날아갈 길은 서버 판정과 같은 함수로 구한다 */
export function createSnowAiming(map: MapDef, obstacles: readonly SnowObstacle[]): SnowAiming {
  let scene: AimScene | null = null;
  let target: (AimTarget & SnowTarget) | null = null;
  let sincePick = PICK_EVERY_MS;
  // 대상을 놓친 고리는 마지막 자리에서 사라진다
  const ring = { x: 0, y: 0, z: 0, alpha: 0 };
  let dragging = false;
  let pull: SnowDrag | null = null;
  const path: SnowballPath = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
  const end = { t: 0, at: { x: 0, y: 0, z: 0 } };
  const hitAt = { x: 0, y: 0, z: 0 };
  const dot = { x: 0, y: 0, z: 0 };
  const probe = { t: 0, at: { x: 0, y: 0, z: 0 } };

  const yawOf = (d: SnowDrag, ahead: number) =>
    // 화면 위(-y)가 카메라 앞, 오른쪽(+x)이 카메라 오른쪽
    Math.atan2(
      -Math.cos(ahead) * d.x - Math.sin(ahead) * d.y,
      Math.sin(ahead) * d.x - Math.cos(ahead) * d.y,
    );

  const lookAim = createLookAim(map, obstacles);

  const pick = (s: AimScene) => {
    const clear = (way: SnowballPath, sec: number) =>
      flightEnd(map, obstacles, s.from, way, probe).t >= sec &&
      snowTargetHit(way, 0, sec, s.snowmen, hitAt) === null;
    const aim = s.look
      ? lookAim.solve(s.look, s, target, clear)
      : aimSnowball(s.from, s.ahead, s.people, clear, target);
    target = aim.target;
    return aim;
  };

  /** 끌어서 겨눈 방향과 올림. 1인칭은 끄는 만큼 화면이 돌고, 조준점이 가리키는 곳을 그대로 겨눈다 */
  const dragged = (s: AimScene, d: SnowDrag): Shot => {
    if (!s.look) return { ry: yawOf(d, s.ahead), lift: dragLift(d.power) };
    const { ry, lift } = lookAim.solve(s.look, s, null, null);
    return { ry, lift };
  };

  const drawPath = (marks: SnowMarks, s: AimScene, { ry, lift }: Shot) => {
    throwPath(s.from, ry, lift, path);
    flightEnd(map, obstacles, s.from, path, end);
    const body: SnowTarget | null = snowTargetHit(path, 0, end.t, s.bodies, hitAt);
    const at = body ? hitAt : end.at;
    const until = body ? Math.hypot(at.x - path.x, at.z - path.z) : Infinity;
    const line = s.ready ? WARM : IDLE;
    const alpha = s.ready ? 0.95 : 0.45;
    for (let i = 1; i * DOT_SEC < end.t; i++) {
      snowballAt(path, i * DOT_SEC, dot);
      if (Math.hypot(dot.x - path.x, dot.z - path.z) >= until) break;
      let size = DOT_RADIUS;
      if (s.look) {
        const { eye } = s.look;
        const far = Math.hypot(dot.x - eye.x, dot.y - eye.y, dot.z - eye.z);
        if (far < DOT_NEAR_M) continue;
        size *= Math.min(1, far / DOT_FULL_M);
      }
      marks.facing(dot.x, dot.y, dot.z, size, 0, line, alpha);
      if (i % 2 === 0)
        marks.flat(dot.x, groundHeight(map, dot), dot.z, TRACE_RADIUS, 0, line, alpha * 0.5);
    }
    const mark = body && s.ready ? HIT : line;
    if (body) marks.flat(body.x, groundHeight(map, body), body.z, body.r + 0.4, 0.72, mark, alpha);
    if (!body && at.y <= groundHeight(map, at) + 0.05) {
      marks.flat(at.x, at.y, at.z, 0.6, 0.7, mark, alpha);
      return;
    }
    // 벽이나 몸에 막힌 자리는 세운 고리로 그리고, 면에 파묻히지 않게 던지는 쪽으로 조금 당긴다
    const len = Math.hypot(path.vx, path.vz);
    const back = 0.3 / len;
    marks.facing(at.x - path.vx * back, at.y, at.z - path.vz * back, 0.32, 0.62, mark, alpha);
  };

  return {
    get dragging() {
      return dragging;
    },
    get facing() {
      return pull && scene && !scene.look ? yawOf(pull, scene.ahead) : null;
    },
    drag(next) {
      dragging = true;
      pull = next;
    },
    release() {
      const shot = pull && scene ? dragged(scene, pull) : null;
      dragging = false;
      pull = null;
      return shot;
    },
    cancel() {
      dragging = false;
      pull = null;
    },
    auto() {
      if (!scene) return { ry: 0, lift: 0 };
      const { ry, lift } = pick(scene);
      return { ry, lift };
    },
    update(dtMs, next) {
      scene = next;
      sincePick += dtMs;
      if (!next.able) target = null;
      else if (sincePick >= PICK_EVERY_MS) {
        sincePick = 0;
        pick(next);
      }
      const shown = target !== null && !dragging;
      if (target && shown) {
        ring.x = target.x;
        ring.y = target.y;
        ring.z = target.z;
      }
      const goal = shown ? (next.ready ? 0.9 : 0.45) : 0;
      ring.alpha += (goal - ring.alpha) * (1 - Math.exp(-dtMs / RING_TAU_MS));
    },
    draw(marks) {
      if (!scene) return;
      marks.flat(
        ring.x,
        ring.y,
        ring.z,
        RING_RADIUS,
        0.74,
        scene.ready ? WARM : IDLE,
        dragging ? 0 : ring.alpha,
      );
      if (pull) drawPath(marks, scene, dragged(scene, pull));
      const { look, able, ready } = scene;
      if (!look || !able) return;
      const locked = target !== null && !dragging;
      drawCrosshair(marks, look, !ready ? IDLE : locked ? HIT : WARM, ready ? 0.95 : 0.6, locked);
    },
  };
}
