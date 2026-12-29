import { CLONE_TUNING, isWalkable } from '@psv/shared';
import type { CloneAct, CloneInput, CloneMapDef, Vec2, WalkGrid } from '@psv/shared';
import { findPath, nearestWalkable, segmentClear } from '../pathfinding';
import { turnToward } from '../walk';
import { CLONE_STILL, cloneBowlNear, cloneTicks, type CloneMotion } from './motion';
import { cellMiddle, distance } from './nav';

const { tickMs, move, bugeo, clones } = CLONE_TUNING;
const STEP = (move.walkSpeed * tickMs) / 1000;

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
}

const angleTo = (from: Vec2, to: Vec2) => Math.atan2(to.x - from.x, to.z - from.z);

export function createCloneAi(world: CloneWorld, random: () => number): CloneAi {
  const { map, nav, cats } = world;
  const between = ([min, max]: readonly [number, number]) => min + random() * (max - min);
  const ticksIn = (ms: readonly [number, number]) => cloneTicks(between(ms));
  /** 방향을 바꿀 때 손이 따라가는 빠르기. 1이면 키보드처럼 한 번에 꺾는다 */
  const hand = between(clones.hand);

  // 멈춰 있을 때: settle만큼 섰다가 act를 누르고 hold만큼 머문다. 멈추자마자 누르면 사람 손이 아니다
  let walking = false;
  let settle = 0;
  let act: CloneAct | null = null;
  let hold = ticksIn([0, clones.rest.stand.ms[1]]);

  // 걸을 때: heading으로 가되 가끔 aim을 새로 잡고, 실제로 미는 방향(steer)은 aim을 따라간다
  let trip: Trip | null = null;
  let walkLeft = 0;
  let turnLeft = 0;
  let aimLeft = 0;
  let sway = 0;
  let heading = 0;
  let aim = 0;
  let steer: number | null = null;
  let last: Vec2 | null = null;

  function stop(next: CloneAct | null, holdTicks: number): void {
    walking = false;
    trip = null;
    settle = next ? ticksIn(clones.settleMs) : 0;
    act = next;
    hold = holdTicks;
  }

  function rest(): void {
    const { stand, groom, loaf } = clones.rest;
    const roll = random() * (stand.weight + groom.weight + loaf.weight);
    if (roll < stand.weight) stop(null, ticksIn(stand.ms));
    else if (roll < stand.weight + groom.weight) stop('groom', ticksIn(groom.ms));
    else stop('loaf', ticksIn(loaf.ms));
  }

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

  /** 앞이 트인 방향 몇 개 중 덜 붐비는 쪽. 어디로도 못 가면 null */
  function pickHeading(self: Vec2, around: number, spread: number): number | null {
    const far = clones.lookAhead;
    let best: number | null = null;
    let bestRoom = -1;
    for (let i = 0, open = 0; i < 8 && open < 3; i++) {
      const angle = around + (random() * 2 - 1) * spread;
      const end = ahead(self, angle, far);
      if (!segmentClear(nav, self, end)) continue;
      open++;
      const room = nearestCat(self, end);
      if (room <= bestRoom) continue;
      best = angle;
      bestRoom = room;
    }
    if (best !== null) return best;
    // 좁은 곳: 둘레를 고르게 훑고, 그래도 없으면 더 짧게 본다
    const from = random() * Math.PI * 2;
    for (const dist of [far / 2, far / 4, far / 6])
      for (let i = 0; i < 16; i++) {
        const angle = from + (i * Math.PI) / 8;
        if (segmentClear(nav, self, ahead(self, angle, dist))) return angle;
      }
    return null;
  }

  /** 붐비지 않는 그릇 하나로 가는 길. 지금 곁에 있는 그릇은 빼고 고른다 */
  function planTrip(self: Vec2): Trip | null {
    const here = cloneBowlNear(map, self);
    const open = map.bowls.flatMap((b, i) =>
      i !== here && cats.filter((c) => distance(c, b) < 2).length < 2 ? [i] : [],
    );
    const bowl = open[Math.floor(random() * open.length)];
    const at = bowl === undefined ? undefined : map.bowls[bowl];
    if (bowl === undefined || !at || !world.takePath()) return null;
    const goal = nearestWalkable(
      nav,
      ahead(at, random() * Math.PI * 2, random() * 0.6 * bugeo.reach),
    );
    const path = goal && findPath(nav, self, goal);
    return path && { bowl, path, stopAt: (0.2 + random() * 0.75) * bugeo.reach };
  }

  function startWalk(self: Vec2): void {
    walking = true;
    steer = null;
    last = null;
    aimLeft = 0;
    walkLeft = ticksIn(clones.walkMs);
    turnLeft = 0;
    sway = clones.wobble * random();
    heading = random() * Math.PI * 2;
    trip = random() < clones.bowlChance ? planTrip(self) : null;
  }

  /** 다음에 다시 겨눌 때까지 밀 방향을 정한다 */
  function takeAim(self: Vec2): void {
    aimLeft = Math.max(1, ticksIn(clones.reaimMs));
    const off = (random() * 2 - 1) * sway;
    const toward = (to: Vec2) => {
      aimLeft = Math.min(aimLeft, Math.max(1, Math.floor(distance(self, to) / STEP)));
      return angleTo(self, to);
    };
    // 다음에 꺾는 동안 더 나가는 몇 걸음까지 트여 있어야 한다
    const free = (angle: number) =>
      segmentClear(nav, self, ahead(self, angle, (aimLeft + 3) * STEP));

    if (!isWalkable(nav, self)) {
      aim = toward(nearestWalkable(nav, self) ?? self);
      return;
    }
    if (trip) {
      const { path } = trip;
      while (path[1] && (distance(self, path[0]!) < STEP || segmentClear(nav, self, path[1])))
        path.shift();
      const straight = toward(path[0]!);
      aim = free(straight + off) ? straight + off : straight;
      return;
    }
    if (turnLeft > 0 && free(heading + off)) {
      aim = heading + off;
      return;
    }
    // 걷기 시작할 때와 막혔을 때는 아무 쪽으로나, 걷는 중에는 가던 쪽에서 조금 꺾는다
    const fresh = steer === null || turnLeft > 0;
    const next = pickHeading(self, heading, fresh ? Math.PI : clones.turnAngle);
    if (next === null) {
      // 칸 가장자리에 붙어 서면 어느 쪽도 좁아 보인다. 칸 가운데로 가서 다시 본다
      const middle = cellMiddle(nav, self);
      if (distance(self, middle) < STEP) rest();
      else aim = toward(middle);
      return;
    }
    heading = aim = next;
    while (aimLeft > 1 && !free(aim)) aimLeft--;
    turnLeft = Math.max(1, ticksIn(clones.turnMs));
  }

  /** 멈출 때가 됐으면 멈춘다 */
  function maybeStop(self: Vec2): void {
    if (trip) {
      const { bowl, path, stopAt } = trip;
      const there = path.length === 1 && distance(self, path[0]!) < STEP;
      if (!there && distance(self, map.bowls[bowl]!) > stopAt) return;
      if (cloneBowlNear(map, self) === bowl)
        stop('eat', cloneTicks(bugeo.eatMs) + ticksIn(clones.settleMs));
      else rest();
      return;
    }
    if (walkLeft-- > 0) return;
    // 남과 겹쳐 서지 않게 조금 더 걷는다
    if (nearestCat(self, self) < clones.restApart) walkLeft = ticksIn(clones.reaimMs);
    else rest();
  }

  return {
    think(self) {
      if (walking) maybeStop(self);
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
        startWalk(self);
      }
      if (last && distance(last, self) < STEP / 2) {
        // 벽에 걸렸다. 가던 길을 버리고 다른 쪽으로 간다
        trip = null;
        aimLeft = turnLeft = 0;
        steer = null;
      }
      turnLeft--;
      if (aimLeft-- <= 0 || (!trip && turnLeft === 0)) takeAim(self);
      if (!walking) return CLONE_STILL;
      steer = steer === null ? aim : turnToward(steer, aim, hand);
      last = { x: self.x, z: self.z };
      return { x: Math.sin(steer), z: Math.cos(steer), run: false, act: null };
    },
  };
}
