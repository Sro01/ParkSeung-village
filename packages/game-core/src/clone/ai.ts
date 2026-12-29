import { CLONE_TUNING, isWalkable } from '@psv/shared';
import type { CloneAct, CloneInput, CloneMapDef, Vec2, WalkGrid } from '@psv/shared';
import { findPath, nearestWalkable, segmentClear } from '../pathfinding';
import { canStand, wrapAngle } from '../walk';
import {
  CLONE_STILL,
  cloneAngle,
  cloneBowlNear,
  cloneTicks,
  cloneTurn,
  type CloneMotion,
} from './motion';
import { cellMiddle, distance } from './nav';

const { tickMs, move, bugeo, clones } = CLONE_TUNING;
const STEP = (move.walkSpeed * tickMs) / 1000;
// 방향이 눈금으로만 바뀌어 한 점에 정확히 닿지 못한다. 이 안에 들면 닿은 것이다
const ARRIVE = STEP * 2;
// 다음에 꺾는 동안 더 나가는 걸음 수. 여기까지 트여 있어야 벽에 비비지 않는다
const TURN_ROOM = Math.ceil(move.directions / 2 / move.turnSteps);
/** 벽을 피해 틀어 볼 눈금 수. 덜 트는 것부터 */
const NUDGE = [0, 2, -2, 4, -4, 7, -7, 10, -10];
const EIGHTH = Math.PI / 4;

/** 분신들이 함께 보는 것 */
export interface CloneWorld {
  map: CloneMapDef;
  /** `createCloneNav`의 격자 */
  nav: WalkGrid;
  /** 화면의 씅질이 전부(자기 포함). 누가 사람인지는 분신도 모른다 */
  cats: readonly Vec2[];
  /** 이번 틱에 길을 찾아도 되면 true. 한 틱에 하나만 찾게 해서 서버가 몰리지 않게 한다 */
  takePath(): boolean;
}

/** 분신 한 마리의 머리. 몸을 직접 움직이지 못하고 사람과 같은 모양의 입력만 낸다 */
export interface CloneAi {
  /** 이번 틱에 누를 것. 틱마다 한 번 부른다. self는 `world.cats`에 든 것과 같은 객체다 */
  think(self: Readonly<CloneMotion>): CloneInput;
}

/** 북어 그릇으로 가는 길 */
interface Trip {
  bowl: number;
  path: Vec2[];
  /** 그릇에서 이만큼 떨어진 곳에 선다 */
  stopAt: number;
  /** 곧장 가지 않고 가끔 옆으로 꺾는다 */
  stroll: boolean;
}

const angleTo = (from: Vec2, to: Vec2) => Math.atan2(to.x - from.x, to.z - from.z);

export function createCloneAi(world: CloneWorld, random: () => number): CloneAi {
  const { map, nav, cats } = world;
  const between = ([min, max]: readonly [number, number]) => min + random() * (max - min);
  const ticksIn = (ms: readonly [number, number]) => cloneTicks(between(ms));
  /** 키보드로 걷는 사람처럼 45도 단위로만 꺾는다 */
  const keys = random() < clones.keysShare;
  /** 손이 얼마나 흔들리는지. 0이면 꺾을 때 말고는 똑바로 간다 */
  const loose = keys ? 0 : random() ** 2;
  const snap = (turn: number) => (keys ? Math.round(turn / EIGHTH) * EIGHTH : turn);

  /** 걷기 시작할 때 손이 쏠리는 비율 */
  const clumsy = random() * clones.clumsy;
  const chance = (p: number) => random() < p;
  /** 1부터 max까지의 정수 */
  const upTo = (max: number) => 1 + Math.floor(random() * max);

  // 멈춰 있을 때: settle만큼 섰다가 act를 누르고 hold만큼 머문다
  let walking = false;
  let settle = 0;
  let act: CloneAct | null = null;
  let hold = 0;

  // 걸을 때: heading으로 가되 가끔 aim을 새로 잡고, 실제로 미는 방향(steer)을 dragLeft 틱에 걸쳐 aim까지 옮긴다
  let trip: Trip | null = null;
  let walkLeft = 0;
  let turnLeft = 0;
  let aimLeft = 0;
  let dragLeft = 1;
  let heading = random() * Math.PI * 2;
  let aim = 0;
  let steer: number | null = null;
  let last: Vec2 | null = null;
  /** 걷다가 잠깐 손을 뗀 틱 */
  let gap = 0;
  /** 손이 쏠려 빗나간 각과 남은 틱 */
  let slip = 0;
  let slipLeft = 0;
  /** 한 걸음 더 간 다음에 할 멈춤 */
  let stopping: (() => void) | null = null;
  /** 이번 걸음은 남과 가까이 서도, 벽에 바짝 붙어도 된다 */
  let close = false;
  let snug = false;

  /** next를 누르고(null이면 그냥 서서) 머문다 */
  function stay(next: CloneAct | null, holdTicks: number, wait: number): void {
    walking = false;
    trip = null;
    settle = wait;
    act = next;
    hold = holdTicks;
  }

  /** 멈춘 다음 버튼을 누르기까지 */
  const reaction = () => (chance(clones.quickChance) ? upTo(2) - 1 : ticksIn(clones.settleMs));

  function holdFor(ms: readonly [number, number]): number {
    if (chance(clones.cutChance)) return upTo(cloneTicks(ms[0]));
    return ticksIn(chance(clones.lingerChance) ? clones.lingerMs : ms);
  }

  /** 다 먹고 조금 있을 만큼. 가끔은 먹다 만다 */
  function mealTicks(): number {
    const meal = cloneTicks(bugeo.eatMs);
    return chance(clones.cutChance) ? upTo(meal - 1) : meal + reaction();
  }

  function pickRest(): 'stand' | 'groom' | 'loaf' {
    const { stand, groom, loaf } = clones.rest;
    const roll = random() * (stand.weight + groom.weight + loaf.weight);
    if (roll < stand.weight) return 'stand';
    return roll < stand.weight + groom.weight ? 'groom' : 'loaf';
  }

  /** 걷다가 멈춰 쉰다 */
  function rest(): void {
    const kind = pickRest();
    const ticks = holdFor(clones.rest[kind].ms);
    if (kind === 'stand') stay(null, ticks, 0);
    else stay(kind, ticks, reaction());
  }

  /** 쉬던 자리에서 걷지 않고 다른 동작으로 이어 간다 */
  function restOn(self: Readonly<CloneMotion>): void {
    const { action } = self;
    if (action !== 'eat' && cloneBowlNear(map, self) !== null && chance(clones.eatAgain)) {
      stay('eat', mealTicks(), 0);
      return;
    }
    const kind = pickRest();
    const ticks = holdFor(clones.rest[kind].ms);
    const on = action === 'groom' || action === 'loaf' ? action : null;
    // 하던 것을 한 번 더 누르면 풀린다. 먹던 것은 풀 수 없어 그대로 마저 먹는다
    if (kind === 'stand' || kind === action) stay(on, ticks, 0);
    else stay(kind, ticks, 0);
  }

  // 처음부터 쉬는 중이었던 것처럼 시작한다. 저마다 다른 때에 움직이기 시작한다
  rest();
  hold = Math.floor(random() * hold);

  const ahead = (from: Vec2, angle: number, dist: number): Vec2 => ({
    x: from.x + Math.sin(angle) * dist,
    z: from.z + Math.cos(angle) * dist,
  });

  /** 가장 가까운 다른 씅질이까지의 거리 */
  function nearestCat(self: Vec2, at: Vec2): number {
    let best = Infinity;
    for (const c of cats) if (c !== self) best = Math.min(best, distance(c, at));
    return best;
  }

  /** angle 쪽으로 drag 틱에 걸쳐 돌며 ticks만큼 걸어도 벽에서 떨어져 있는지. 도는 동안 밀려나는 것까지 미리 걸어 본다 */
  function clear(self: Readonly<CloneMotion>, angle: number, ticks: number, drag = 1): boolean {
    const at = { x: self.x, z: self.z };
    let { dir } = self;
    let hand = steer ?? angle;
    for (let t = 0; t < ticks; t++) {
      hand += wrapAngle(angle - hand) / Math.max(1, drag - t);
      dir = cloneTurn(dir, hand);
      at.x += Math.sin(cloneAngle(dir)) * STEP;
      at.z += Math.cos(cloneAngle(dir)) * STEP;
      if (!(snug ? canStand(map, at.x, at.z) : isWalkable(nav, at))) return false;
    }
    return true;
  }

  /** 앞이 트인 방향 몇 개 중 덜 붐비는 쪽. 어디로도 못 가면 null */
  function pickHeading(self: Readonly<CloneMotion>, around: number, spread: number): number | null {
    const far = clones.lookAhead;
    let best: number | null = null;
    let bestRoom = -1;
    for (let i = 0, open = 0; i < 8 && open < 3; i++) {
      const angle = around + snap((random() * 2 - 1) * spread);
      if (!clear(self, angle, far / STEP)) continue;
      open++;
      const room = nearestCat(self, ahead(self, angle, far));
      if (room <= bestRoom) continue;
      best = angle;
      bestRoom = room;
    }
    if (best !== null) return best;
    // 좁은 곳: 둘레를 고르게 훑고, 그래도 없으면 더 짧게 본다
    const from = around + snap(random() * Math.PI * 2);
    for (const dist of [far / 2, far / 4, far / 6])
      for (let i = 0; i < 16; i++) {
        const angle = from + (i * Math.PI) / 8;
        if (clear(self, angle, dist / STEP)) return angle;
      }
    return null;
  }

  /** 붐비지 않는 그릇 하나로 가는 길. 지금 곁에 있는 그릇은 빼고 고른다 */
  function planTrip(self: Vec2): Trip | null {
    const here = cloneBowlNear(map, self);
    const open = map.bowls.flatMap((b, i) =>
      i !== here &&
      cats.filter((c) => distance(c, b) < clones.crowdRadius).length < clones.bowlCrowd
        ? [i]
        : [],
    );
    const bowl = open[Math.floor(random() * open.length)];
    const at = bowl === undefined ? undefined : map.bowls[bowl];
    if (bowl === undefined || !at || !world.takePath()) return null;
    // 그릇 둘레의 몇 자리 중 가장 비어 있는 쪽
    const spots = Array.from({ length: 3 }, () =>
      ahead(at, random() * Math.PI * 2, random() * clones.bowlScatter * bugeo.reach),
    );
    const spot = spots.reduce((a, b) => (nearestCat(self, b) > nearestCat(self, a) ? b : a));
    const goal = nearestWalkable(nav, spot);
    const path = goal && findPath(nav, self, goal);
    return (
      path && {
        bowl,
        path,
        stopAt: between(clones.bowlStop) * bugeo.reach,
        stroll: chance(clones.strollChance),
      }
    );
  }

  function startWalk(self: Vec2): void {
    walking = true;
    steer = null;
    last = null;
    aimLeft = 0;
    turnLeft = 0;
    close = chance(clones.closeChance);
    snug = chance(clones.snugChance);
    const tap = chance(clones.tapChance);
    walkLeft = tap ? upTo(5) - 1 : ticksIn(clones.walkMs);
    trip = !tap && chance(clones.bowlChance) ? planTrip(self) : null;
  }

  /** 트여 있으면 가끔은 다음에 겨눌 때까지 천천히 끌어 돈다 */
  function drag(self: Readonly<CloneMotion>): void {
    const ticks = 1 + Math.floor(random() * aimLeft);
    if (chance(clones.dragChance * loose) && clear(self, aim, aimLeft + TURN_ROOM, ticks))
      dragLeft = ticks;
  }

  /** 다음에 다시 겨눌 때까지 밀 방향을 정한다 */
  function takeAim(self: Readonly<CloneMotion>): void {
    dragLeft = keys ? 1 : 1 + Math.floor(random() * clones.flickTicks);
    aimLeft = Math.max(1, ticksIn(clones.reaimMs));
    const off = (random() * 2 - 1) * clones.wobble * loose;
    const toward = (to: Vec2) => {
      aimLeft = Math.min(aimLeft, Math.max(1, Math.floor(distance(self, to) / STEP)));
      return angleTo(self, to);
    };
    // 벽을 꺼리지 않을 때는 닿기 직전에야 돌아선다
    const room = snug ? 1 : TURN_ROOM;
    const free = (angle: number) => clear(self, angle, aimLeft + room, dragLeft);

    if (!snug && !isWalkable(nav, self)) {
      aim = toward(nearestWalkable(nav, self) ?? self);
      return;
    }
    if (trip) {
      const { path } = trip;
      while (path[1] && (distance(self, path[0]!) < ARRIVE || segmentClear(nav, self, path[1])))
        path.shift();
      const next = path[0]!;
      const from = steer ?? heading;
      if (trip.stroll && turnLeft <= 0) {
        // 돌아 나온 자리에서도 다음 점이 보일 때만 옆길로 샌다
        turnLeft = Math.max(1, ticksIn(clones.turnMs));
        const side = from + snap((random() * 2 - 1) * clones.turnAngle);
        if (free(side) && segmentClear(nav, ahead(self, side, aimLeft * STEP), next)) {
          heading = aim = side;
          return;
        }
      }
      const straight = toward(next);
      const near = distance(self, next) < clones.lookAhead / 2;
      if (
        !near &&
        steer !== null &&
        Math.abs(wrapAngle(straight - aim)) < clones.tolerance &&
        free(aim)
      )
        return;
      const loosely = keys && !near ? from + snap(wrapAngle(straight - from)) : straight + off;
      const eighths = keys && !near ? [0, EIGHTH, -EIGHTH, 2 * EIGHTH, -2 * EIGHTH] : [0];
      const open = eighths.map((turn) => loosely + turn).find(free);
      if (open !== undefined) {
        heading = aim = open;
        drag(self);
        return;
      }
      // 벽 가까이나 모퉁이에서는 머뭇거리지 않고, 벽에서 떨어지는 쪽으로 조금씩 틀어 간다
      dragLeft = 1;
      aimLeft = Math.min(aimLeft, 3);
      const nudgeFor = (room: number) =>
        NUDGE.find((n) => clear(self, straight + cloneAngle(n), aimLeft + room));
      const nudge = nudgeFor(TURN_ROOM) ?? nudgeFor(TURN_ROOM / 2) ?? nudgeFor(1);
      heading = aim = straight + cloneAngle(nudge ?? 0);
      return;
    }
    if (steer !== null && turnLeft > 0 && chance(clones.curveChance)) {
      const ticks = ticksIn(clones.curveMs);
      const end = heading + (random() * 2 - 1) * 0.9 * Math.PI;
      if (clear(self, end, ticks + room, ticks)) {
        heading = aim = end;
        aimLeft = dragLeft = ticks;
        turnLeft = Math.max(turnLeft, ticks + 1);
        return;
      }
    }
    if (turnLeft > 0 && free(heading + off)) {
      aim = heading + off;
      drag(self);
      return;
    }
    // 걷기 시작할 때와 막혔을 때는 아무 쪽으로나, 걷는 중에는 가던 쪽에서 조금 꺾는다
    const fresh = steer === null || turnLeft > 0;
    const next = pickHeading(self, heading, fresh ? Math.PI : clones.turnAngle);
    if (next === null) {
      // 칸 가장자리에 붙어 서면 어느 쪽도 좁아 보인다. 칸 가운데로 가서 다시 본다
      const middle = cellMiddle(nav, self);
      if (distance(self, middle) < ARRIVE) rest();
      else aim = toward(middle);
      return;
    }
    heading = aim = next;
    while (aimLeft > 1 && !free(aim)) aimLeft--;
    turnLeft = Math.max(1, ticksIn(clones.turnMs));
    if (fresh) dragLeft = 1;
    else drag(self);
  }

  /** 몇 틱 동안 한두 눈금(키보드는 45도) 빗나가게 민다. 벽 쪽이면 하지 않는다 */
  function slipHand(self: Readonly<CloneMotion>, ticks: number): void {
    const off = (keys ? EIGHTH : cloneAngle(1 + random() * 2.5)) * (chance(0.5) ? 1 : -1);
    if (!clear(self, aim + off, TURN_ROOM / 2)) return;
    slip = off;
    slipLeft = ticks;
  }

  /** 바로 멈추거나, 손을 떼며 한 걸음 빗나간 다음 멈춘다 */
  function finish(self: Readonly<CloneMotion>, then: () => void): void {
    if (chance(clumsy / 3)) slipHand(self, 1);
    if (slipLeft > 0) stopping = then;
    else then();
  }

  /** 멈출 때가 됐으면 멈춘다 */
  function maybeStop(self: Readonly<CloneMotion>): void {
    if (trip) {
      const { bowl, path, stopAt } = trip;
      const there = path.length === 1 && distance(self, path[0]!) < ARRIVE;
      if (!there && distance(self, map.bowls[bowl]!) > stopAt) return;
      if (!close && nearestCat(self, self) < clones.eatApart) {
        if (!there) return;
        trip = null;
        turnLeft = 0;
        return;
      }
      finish(self, () => {
        if (cloneBowlNear(map, self) !== bowl || chance(clones.skipChance)) rest();
        else stay('eat', mealTicks(), reaction());
      });
      return;
    }
    if (walkLeft-- > 0) return;
    // 남과 겹쳐 서지 않게 조금 더 걷는다
    if (!close && nearestCat(self, self) < clones.restApart) walkLeft = ticksIn(clones.reaimMs);
    else finish(self, rest);
  }

  return {
    think(self) {
      if (gap > 0) {
        gap--;
        return CLONE_STILL;
      }
      if (stopping) {
        stopping();
        stopping = null;
      } else if (walking) maybeStop(self);
      if (!walking) {
        if (settle > 0) {
          settle--;
          return CLONE_STILL;
        }
        if (act) {
          const now = act;
          act = null;
          return { ...CLONE_STILL, act: now };
        }
        if (hold > 0) {
          hold--;
          return CLONE_STILL;
        }
        if (chance(clones.restAgain)) {
          restOn(self);
          const now = act;
          act = null;
          return { ...CLONE_STILL, act: now };
        }
        startWalk(self);
      }
      if (last && distance(last, self) < STEP / 2) {
        // 벽에 걸렸다. 가던 길을 버리고 다른 쪽으로 간다
        trip = null;
        aimLeft = turnLeft = 0;
        steer = null;
      }
      turnLeft--;
      const starting = steer === null;
      if (aimLeft-- <= 0 || (!trip && turnLeft === 0)) {
        const turning = turnLeft <= 0 && (!trip || trip.stroll);
        const lift = turning ? clones.gapChance.turn : clones.gapChance.aim;
        if (!starting && !stopping && chance(lift)) {
          // 엄지를 뗐다가 다시 댄다
          gap = upTo(7) - 1;
          aimLeft = 0;
          steer = null;
          last = null;
          return CLONE_STILL;
        }
        takeAim(self);
      }
      if (!walking) return CLONE_STILL;
      if (starting && !stopping && chance(clumsy)) slipHand(self, upTo(3));
      if (steer === null || slip !== 0) steer = aim;
      else steer += wrapAngle(aim - steer) / dragLeft;
      if (slipLeft > 0) {
        slipLeft--;
        steer = aim + slip;
      } else slip = 0;
      dragLeft = Math.max(1, dragLeft - 1);
      last = { x: self.x, z: self.z };
      return { x: Math.sin(steer), z: Math.cos(steer), run: false, act: null };
    },
  };
}
