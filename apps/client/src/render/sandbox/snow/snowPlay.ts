import {
  canDecorate,
  isWarm,
  stackTarget,
  standBody,
  SNOW_BODY_RADIUS,
  snowObstacles,
  throwPath,
  type AimTarget,
  type SnowTarget,
} from '@psv/game-core';
import {
  groundHeight,
  type MapDef,
  SNOWMAN_MIN_RADIUS,
  SNOWMAN_REACH_M,
  type Snowman,
  type SnowmanLook,
  type Vec2,
} from '@psv/shared';
import { Group, type PerspectiveCamera } from 'three';
import { snowSplat, snowThrow } from '@/audio/audio';
import type { PlayerView, RoomHandle } from '@/net/room';
import type { QualityTier } from '../../quality';
import type { AvatarManager, ResidentSnapshot, ResidentView } from '../avatars';
import { createBodySnow } from './bodySnow';
import { createHitFeel } from './hitFeel';
import { createFootprints } from './footprints';
import { createHandView } from './handView';
import type { Look } from './lookAim';
import { createRollingBalls } from './rollingBalls';
import { createSnowfall } from './snowfall';
import { createSnowAiming, type AimScene, type Shot } from './snowAiming';
import { createSnowballs } from './snowballs';
import { createSnowMarks } from './snowMarks';
import { createSnowPuffs } from './snowPuffs';
import { createSnowmanTag } from './snowmanTag';
import { createSnowmenLayer } from './snowmenLayer';
import {
  blockBySnowmen,
  canAimSnow,
  canRollSnow,
  canThrowSnow,
  decorateYaw,
  FULL_POUCH,
  refillPouch,
  snowmanNear,
  takeSnowball,
  type SnowDrag,
  type SnowHands,
  type SnowPouch,
} from './snowRules';

/** 화면이 읽는 내 눈 놀이 상태. 바뀔 때만 새 객체로 알린다 */
export interface SnowStatus {
  /** 손에 쥔 눈덩이 */
  balls: number;
  /** 다음 눈덩이가 채워지는 시각(performance.now). 다 찼으면 null */
  refillAt: number | null;
  canThrow: boolean;
  /** 끌어서 겨눌 수 있다. 얼거나 앉거나 굴리거나 간식을 들었거나 연출 중이면 겨누던 것도 취소된다 */
  canAim: boolean;
  canRoll: boolean;
  /** 눈덩이를 굴리는 중 */
  rolling: boolean;
  /** 굴리던 덩이를 곁의 눈사람에 쌓을 수 있다 */
  stackable: boolean;
  /** 굴리던 덩이가 새 눈사람을 세우기에는 아직 작다 */
  small: boolean;
  /** 손이 닿는 꾸밀 수 있는 눈사람. 꾸미는 중이면 그 눈사람을 붙든다 */
  snowman: string | null;
  frozen: boolean;
  /** 이 방에서 맞힌 횟수 */
  hits: number;
  /** 내가 맞은 횟수(서리 효과를 다시 트는 값) */
  struck: number;
}

export const EMPTY_SNOW: SnowStatus = {
  balls: FULL_POUCH.count,
  refillAt: null,
  canThrow: false,
  canAim: false,
  canRoll: false,
  rolling: false,
  stackable: false,
  small: false,
  snowman: null,
  frozen: false,
  hits: 0,
  struck: 0,
};

/** 씬이 매 프레임 넘기는 내 모습 */
export interface SnowSelf {
  id: string | null;
  view: ResidentView;
  /** 서 있는 곳과 바라보는 방향 */
  pose: { x: number; z: number; ry: number };
  /** 앉거나 씅질이를 데리고 있거나 연출 중이라 눈을 만질 수 없다 */
  busy: boolean;
  chased: boolean;
  /** 카메라 앞쪽 방향 */
  ahead: number;
  /** 1인칭으로 보고 있으면 그 눈 */
  look: Look | null;
  /** 1인칭이라 내 몸을 그리지 않는다 */
  hidden: boolean;
}

export interface SnowPlay {
  readonly root: Group;
  /** 눈사람이 되어 움직일 수 없다 */
  readonly frozen: boolean;
  /** 눈덩이를 굴리는 중 */
  readonly rolling: boolean;
  /** 손이 닿는 꾸밀 수 있는 눈사람 */
  readonly snowman: string | null;
  /** 그 눈사람의 만든 사람 이름표 위 자리. 없는 눈사람이면 null */
  floatOf(id: string): (Vec2 & { y: number }) | null;
  /** 눈사람을 꾸미는 중 */
  readonly decorating: boolean;
  /** 끌어서 겨누거나 막 던져서 바라볼 방향. 없으면 null */
  readonly facing: number | null;
  /** 던지기 버튼을 끌어 겨누는 중 */
  readonly aiming: boolean;
  /** 꾸미기를 막 열어 눈사람 앞면으로 카메라를 돌리는 중이면 그 방향 */
  readonly viewYaw: number | null;
  /** 톡 눌러 던진다(고리가 그려진 사람에게, 없으면 화면 앞쪽으로) */
  throwSnow(): void;
  /** 던지기 버튼을 누른 채 끄는 중. null = 가운데로 되돌려 지금 떼면 취소되는 상태 */
  aimSnow(drag: SnowDrag | null): void;
  /** 끌기를 끝낸다. fire면 겨눈 대로 던진다 */
  endAim(fire: boolean): void;
  /** 이번 걸음(next)이 눈사람을 뚫지 않게 고친다 */
  block(from: Vec2, next: Vec2, stands: (x: number, z: number) => boolean): void;
  /** 꾸미는 동안 고른 모습. null이면 서버 모습으로 돌아간다 */
  previewSnowman(id: string, look: SnowmanLook | null): void;
  update(
    dtMs: number,
    nowMs: number,
    self: SnowSelf,
    remote: readonly ResidentSnapshot[],
    quality: QualityTier,
  ): void;
  /** 카메라가 자리 잡은 뒤 만든 사람 이름표를 놓는다. shown이 false면 숨긴다 */
  updateTag(size: { width: number; height: number }, shown: boolean): void;
  dispose(): void;
}

// 던진 뒤 이만큼은 걷는 방향 대신 던진 쪽을 본다
const FACE_MS = 260;
// 꾸미기를 열면 이만큼만 카메라를 돌리고, 그 뒤로는 손으로 돌릴 수 있다
const TURN_VIEW_MS = 900;
const SPEED_TAU_MS = 180;

// 이름표를 읽을 만큼 가까운 거리
const TAG_RANGE_M = 3.5;
// 눈사람 머리 끝에서 이름표까지, 이름표를 넘어 꾸미기 버튼까지
const TAG_LIFT_M = 0.12;
const FLOAT_LIFT_M = 0.5;
const ME = '';
const anyone = () => true;

interface Seen extends AimTarget, SnowTarget {
  id: string;
  snowed: number;
  frozen: boolean;
  /** 겨눌 수 있다(숨겼거나 얼었거나 앉았거나 따뜻한 자리면 아니다) */
  aimable: boolean;
  /** 이번 프레임에 보였다 */
  fresh: boolean;
}

/** 눈 놀이 맵의 눈싸움과 눈사람. 판정은 서버가 하고 여기서는 겨누고 그린다 */
export function createSnowPlay(
  map: MapDef,
  handle: RoomHandle,
  avatars: Pick<AvatarManager, 'get'>,
  onStatus: (status: SnowStatus | null) => void,
  container: HTMLElement,
  camera: PerspectiveCamera,
): SnowPlay {
  const root = new Group();
  root.name = 'SnowPlay';
  const puffs = createSnowPuffs();
  const obstacles = snowObstacles(map);
  const balls = createSnowballs(map, obstacles, puffs, snowSplat);
  const aiming = createSnowAiming(map, obstacles);
  const aimMarks = createSnowMarks();
  const bodies = createBodySnow();
  const snowmen = createSnowmenLayer(map, puffs);
  const rolls = createRollingBalls(map);
  const snowfall = createSnowfall();
  const steps = createFootprints(map);
  const tag = createSnowmanTag(container, camera);
  const hand = createHandView();
  root.add(
    snowfall.points,
    steps.mesh,
    puffs.mesh,
    balls.mesh,
    aimMarks.mesh,
    snowmen.mesh,
    rolls.mesh,
    bodies.mesh,
    hand.mesh,
  );

  const others = new Map<string, Seen>();
  /** 내 눈덩이가 맞을 수 있는 몸(다른 주민과 눈사람) */
  const targets: SnowTarget[] = [];
  /** 겨눌 수 있는 주민 */
  const people: Seen[] = [];
  /** 꾸미는 중인 눈사람 */
  let held: string | null = null;
  let me: SnowSelf | null = null;
  const feet = { x: 0, y: 0, z: 0 };
  const aimScene: AimScene = {
    from: feet,
    ahead: 0,
    people,
    bodies: targets,
    snowmen: snowmen.bodies,
    able: false,
    ready: false,
    look: null,
  };
  const mySnow = { snowed: 0, frozen: false };
  let pouch: SnowPouch = FULL_POUCH;
  let faceYaw = 0;
  let faceUntil = 0;
  let viewYaw = 0;
  let viewUntil = 0;
  let status = EMPTY_SNOW;
  const sample = { ...EMPTY_SNOW };
  const hands: SnowHands = { free: false, chased: false, roll: 0, treat: '', warm: false };
  let struck = 0;
  const feel = createHitFeel();

  const report = () => {
    let key: keyof SnowStatus;
    for (key in sample)
      if (sample[key] !== status[key]) {
        status = { ...sample };
        onStatus(status);
        return;
      }
  };

  /** 맞거나 풀린 순간의 몸짓과 가루 */
  const react = (
    view: ResidentView | undefined,
    before: { snowed: number; frozen: boolean },
    p: PlayerView,
    at: { x: number; y: number; z: number },
  ) => {
    const snowed = p.snowed ?? 0;
    const frozen = p.frozen ?? false;
    if (frozen !== before.frozen) {
      // 껍데기가 생기거나 깨진다
      puffs.burst(at.x, at.y + 0.6, at.z, 22, frozen ? 1.6 : 3, 0.12);
      if (!frozen) snowSplat(at);
    } else if (snowed > before.snowed) view?.play('bitten', { timeScale: 1.6 });
    before.snowed = snowed;
    before.frozen = frozen;
  };

  /** 꾸밀 수 있는 눈사람. 꾸미던 것은 조금 멀어져도 놓치지 않는다 */
  const reachable = (at: Vec2): string | null => {
    const kept = held && snowmanNear(at, snowmen.list, (s) => s.id === held, SNOWMAN_REACH_M + 0.3);
    return (kept || snowmanNear(at, snowmen.list, (s) => canDecorate(s.balls)))?.id ?? null;
  };

  const see = (snap: ResidentSnapshot, dt: number) => {
    const p = handle.state.players.get(snap.id);
    if (!p) return;
    const body = snap.place?.still ?? snap;
    const y = groundHeight(map, body);
    let seen = others.get(snap.id);
    if (!seen) {
      seen = {
        id: snap.id,
        x: body.x,
        z: body.z,
        y,
        vx: 0,
        vz: 0,
        r: SNOW_BODY_RADIUS,
        y0: 0,
        y1: 0,
        snowed: p.snowed ?? 0,
        frozen: p.frozen ?? false,
        aimable: false,
        fresh: true,
      };
      others.set(snap.id, seen);
    } else if (dt > 0) {
      const k = 1 - Math.exp(-dt / SPEED_TAU_MS);
      seen.vx += ((body.x - seen.x) / (dt / 1000) - seen.vx) * k;
      seen.vz += ((body.z - seen.z) / (dt / 1000) - seen.vz) * k;
    }
    seen.x = body.x;
    seen.z = body.z;
    seen.y = y;
    seen.fresh = true;
    const view = avatars.get(snap.id);
    // 겨누는 높이(y)는 땅 그대로 둔다. 뛴 높이까지 앞질러 겨누면 피할 수 없다
    standBody(seen, y, view?.jumpHeight ?? 0);
    react(view, seen, p, seen);
    if (snap.place === null && !view?.airborne) steps.walk(snap.id, snap.x, snap.z, view?.running);
    seen.aimable =
      !seen.frozen && snap.place === null && snap.exclusive === '' && !isWarm(map, seen);
    if (view) bodies.add(view, seen.snowed, seen.frozen);
    if ((p.roll ?? 0) > 0) rolls.add(snap.id, snap.x, snap.z, snap.ry, p.roll ?? 0, dt);
    targets.push(seen);
    if (seen.aimable) people.push(seen);
  };

  const shoot = ({ ry, lift }: Shot) => {
    const now = performance.now();
    if (!me || !status.canThrow) return;
    const left = takeSnowball(pouch, now);
    if (!left) return;
    pouch = left;
    const { pose, view } = me;
    const from = { x: pose.x, y: groundHeight(map, pose) + view.jumpHeight, z: pose.z };
    balls.throwMine(pose, throwPath(from, ry, lift), now);
    // 걷는 중이면 서버가 아는 자리가 조금 뒤다. 화면에서 겨눈 자리에서 던지게 먼저 맞춘다
    handle.setLocalPose(pose, now, true);
    handle.send('throwSnow', { ry, lift });
    view.throwArm();
    hand.swing();
    snowThrow();
    faceYaw = ry;
    faceUntil = now + FACE_MS;
    sample.balls = pouch.count;
    sample.refillAt = pouch.refillAt;
    report();
  };

  const topOf = (s: Snowman) => groundHeight(map, s) + snowmen.heightOf(s.id);

  const offs = [
    handle.onEvent('snowThrown', (m) => {
      const mine = m.from === me?.id;
      balls.thrown(m, mine, performance.now());
      if (mine) return;
      avatars.get(m.from)?.throwArm();
      snowThrow(m);
    }),
    handle.onEvent('snowHit', (m) => balls.hit(m)),
    handle.on('snowmen', snowmen.set),
  ];

  return {
    root,
    get frozen() {
      return mySnow.frozen;
    },
    get rolling() {
      return status.rolling;
    },
    get snowman() {
      return status.snowman;
    },
    floatOf(id) {
      const s = snowmen.list.find((x) => x.id === id);
      return s ? { x: s.x, y: topOf(s) + FLOAT_LIFT_M, z: s.z } : null;
    },
    get decorating() {
      return held !== null;
    },
    get aiming() {
      return aiming.dragging;
    },
    get facing() {
      return aiming.facing ?? (performance.now() < faceUntil ? faceYaw : null);
    },
    get viewYaw() {
      return performance.now() < viewUntil ? viewYaw : null;
    },
    throwSnow: () => shoot(aiming.auto()),
    aimSnow: (drag) => aiming.drag(drag),
    endAim(fire) {
      const shot = aiming.release();
      if (fire && shot) shoot(shot);
    },
    block: (from, next, stands) => blockBySnowmen(from, next, snowmen.list, stands),
    previewSnowman(id, look) {
      const opened = snowmen.list.find((s) => s.id === id);
      if (look && held !== id && opened && me) {
        viewYaw = decorateYaw(opened, me.pose);
        viewUntil = performance.now() + TURN_VIEW_MS;
      }
      held = look ? id : null;
      snowmen.preview(id, look);
    },
    update(dt, now, self, remote, quality) {
      snowfall.update(dt, camera, quality);
      steps.update(dt);
      me = self;
      bodies.begin();
      const p = self.id ? handle.state.players.get(self.id) : undefined;
      if (p) {
        const { pose, view } = self;
        if (!view.airborne) steps.walk(ME, pose.x, pose.z, view.running);
        if ((p.snowed ?? 0) > mySnow.snowed) struck += 1;
        feet.x = pose.x;
        feet.y = groundHeight(map, pose) + view.jumpHeight;
        feet.z = pose.z;
        react(view, mySnow, p, feet);
        if (!self.hidden) bodies.add(view, mySnow.snowed, mySnow.frozen);
        feel.update(struck, p.snowHits ?? 0, camera, dt);
      }
      targets.length = 0;
      people.length = 0;
      for (const seen of others.values()) seen.fresh = false;
      rolls.begin();
      for (const snap of remote) see(snap, dt);
      const roll = p?.roll ?? 0;
      if (roll > 0) rolls.add(ME, self.pose.x, self.pose.z, self.pose.ry, roll, dt);
      rolls.end();
      bodies.end();
      for (const body of snowmen.bodies) targets.push(body);
      for (const [id, seen] of others)
        if (!seen.fresh) {
          others.delete(id);
          steps.forget(id);
        }
      puffs.update(dt);
      snowmen.update(dt, self.pose);

      pouch = refillPouch(pouch, now);
      sample.balls = pouch.count;
      sample.refillAt = pouch.refillAt;
      sample.frozen = mySnow.frozen;
      hands.free = p !== undefined && !self.busy && !mySnow.frozen;
      hands.chased = self.chased;
      hands.roll = roll;
      hands.treat = p?.treat ?? '';
      hands.warm = isWarm(map, self.pose);
      sample.rolling = roll > 0;
      sample.canThrow = canThrowSnow(hands);
      sample.canAim = canAimSnow(hands);
      sample.canRoll = canRollSnow(hands);
      sample.stackable = roll > 0 && stackTarget(map, snowmen.list, self.pose) !== null;
      sample.small = roll > 0 && roll < SNOWMAN_MIN_RADIUS;
      sample.snowman = hands.free && roll === 0 ? reachable(self.pose) : null;
      sample.hits = p?.snowHits ?? 0;
      sample.struck = struck;
      report();

      balls.update(dt, now, targets, self.look?.eye);
      if (!sample.canAim) aiming.cancel();
      aimScene.ahead = self.ahead;
      aimScene.snowmen = snowmen.bodies;
      aimScene.look = self.look;
      aimScene.able = sample.canThrow;
      aimScene.ready = sample.canThrow && pouch.count > 0;
      aiming.update(dt, aimScene);
      aimMarks.begin();
      balls.drawShadows(aimMarks);
      aiming.draw(aimMarks);
      aimMarks.end();
      hand.update(dt, self.look !== null && sample.canThrow, self.view, pouch.count > 0, camera);
    },
    updateTag(size, shown) {
      const near = shown && me ? snowmanNear(me.pose, snowmen.list, anyone, TAG_RANGE_M) : null;
      tag.update(near, near ? topOf(near) + TAG_LIFT_M : 0, size);
    },
    dispose() {
      for (const off of offs) off();
      tag.dispose();
      snowmen.dispose();
      rolls.dispose();
      onStatus(null);
      balls.dispose();
      aimMarks.dispose();
      hand.dispose();
      puffs.dispose();
      snowfall.dispose();
      steps.dispose();
      bodies.dispose();
    },
  };
}
