import type { GuestSpot } from '@psv/game-core';
import { furnitureDef, type CatStateName } from '@psv/shared';
import type { CatClip } from './catView';

export interface CatPose {
  x: number;
  y: number;
  z: number;
  facing: number;
  scale: number;
}

const GLIDE_MS = 380;
const HOUSE_IN_MS = 950;
const HOUSE_OUT_MS = 650;
// 숨숨집: 몸은 굴에 들어가고 얼굴만 입구 밖으로 나오는 크기와 자리
const HOUSE = { scale: 1.3, forward: 0.12, turnScale: 0.95, turnAt: 0.55 } as const;
// 기본 크기로 가운데에 앉으면 등받이·발판에 박히거나 옆 사람과 겹치는 가구: 앞으로 당기는 거리(m)와 배율
const FIT: Readonly<Record<string, { forward: number; scale: number }>> = {
  furn_chair: { forward: 0.14, scale: 1.25 },
  furn_armchair: { forward: 0.18, scale: 1.25 },
  furn_sofa: { forward: 0.18, scale: 1.25 },
  furn_bed: { forward: -0.12, scale: 1.3 },
};

/** 가구 위에서 쉬는 상태를 그 자리에 맞는 자세로. 없는 상태(쓰다듬기 반응 등)는 원래 클립을 쓴다 */
const LIE_CLIPS: Partial<Record<CatStateName, CatClip>> = {
  idle: 'lie',
  loaf: 'lie',
  nap: 'curl',
  groom: 'lie',
  lickNose: 'lie',
  bellyUp: 'lie',
};
const SIT_CLIPS: Partial<Record<CatStateName, CatClip>> = {
  idle: 'sit',
  loaf: 'sit',
  nap: 'sit',
  bellyUp: 'sit',
};

const furnitureOf = (spot: GuestSpot) => spot.key.slice(0, spot.key.lastIndexOf(':'));
const smooth = (t: number) => t * t * (3 - 2 * t);
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const turnBy = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

export interface GuestMotion {
  set(spot: GuestSpot | null): void;
  /** from에서 다시 잇는다(주민에게 붙어 있다가 떨어졌을 때) */
  resume(from: CatPose): void;
  /** 다음 update는 이어 가지 않고 그 자리에서 시작한다 */
  reset(): void;
  /** live = 서버 위치를 따라가는 모습. 자리가 있으면 그 자리의 모습을, 없으면 live를 pose에 쓴다 */
  update(live: Readonly<CatPose>, state: CatStateName, dtMs: number): Readonly<CatPose>;
  /** 자리 때문에 상태 대신 틀 클립 */
  clip(state: CatStateName): CatClip | null;
}

/** 가구에 자리 잡은 씅질이가 그 자리로 옮겨 가고, 머물고, 떠나는 모습 */
export function createGuestMotion(): GuestMotion {
  const pose: CatPose = { x: 0, y: 0, z: 0, facing: 0, scale: 1 };
  const from: CatPose = { ...pose };
  const goal: CatPose = { ...pose };
  let spot: GuestSpot | null = null;
  /** 쉬는 자리의 상태별 클립 */
  let rest: Partial<Record<CatStateName, CatClip>> | null = null;
  let stage = '';
  let house: 'in' | 'out' | null = null;
  let t = 1;
  let started = false;

  const begin = (next: string) => {
    house = spot?.act === 'inside' ? 'in' : house === 'in' ? 'out' : null;
    stage = next;
    t = 0;
    Object.assign(from, pose);
  };

  const aim = (live: Readonly<CatPose>, scratching: boolean) => {
    Object.assign(goal, live);
    if (!spot) return;
    // 긁지 않을 때(쓰다듬기에 반응할 때 등)는 기둥에서 떨어진 자리에 선다
    const at = spot.act === 'scratch' && !scratching ? { ...spot.at, y: 0 } : spot.place;
    const fit = spot.act === 'inside' ? HOUSE : FIT[furnitureOf(spot)];
    const forward = fit?.forward ?? 0;
    goal.x = at.x + Math.sin(spot.ry) * forward;
    goal.y = at.y;
    goal.z = at.z + Math.cos(spot.ry) * forward;
    goal.facing = spot.ry;
    if (fit) goal.scale = fit.scale;
  };

  /** 머리부터 들어가 안에서 돌아 나와 얼굴을 내민다. 도는 동안은 벽을 뚫지 않게 몸을 줄인다(집에 가려 안 보인다) */
  const enterHouse = (place: GuestSpot['place']) => {
    const { turnAt, turnScale } = HOUSE;
    if (t < turnAt) {
      const k = smooth(t / turnAt);
      pose.x = mix(from.x, place.x, k);
      pose.y = mix(from.y, goal.y, k);
      pose.z = mix(from.z, place.z, k);
      const inward = goal.facing + Math.PI;
      pose.facing = from.facing + turnBy(from.facing, inward) * Math.min(1, k * 2.5);
      pose.scale = mix(from.scale, turnScale, k);
      return;
    }
    const k = (t - turnAt) / (1 - turnAt);
    pose.facing = goal.facing + Math.PI * (1 - smooth(Math.min(1, k * 2)));
    const out = smooth(Math.max(0, k * 2 - 1));
    pose.x = mix(place.x, goal.x, out);
    pose.y = goal.y;
    pose.z = mix(place.z, goal.z, out);
    pose.scale = mix(turnScale, goal.scale, out);
  };

  return {
    set(next) {
      spot = next;
      const lies =
        next && furnitureDef(furnitureOf(next))?.seats?.some((seat) => seat.pose === 'lie');
      rest = next?.act === 'rest' ? (lies ? LIE_CLIPS : SIT_CLIPS) : null;
    },
    resume(at) {
      Object.assign(pose, at);
      begin(stage);
      if (house === 'out') house = null;
    },
    reset() {
      started = false;
    },
    update(live, state, dtMs) {
      const scratching = state === 'scratch';
      const next = spot ? `${spot.key}${spot.act === 'scratch' && scratching ? '!' : ''}` : '';
      if (next !== stage) begin(next);
      if (!started) {
        started = true;
        t = 1;
      }
      aim(live, scratching);
      const ms = house === 'in' ? HOUSE_IN_MS : house === 'out' ? HOUSE_OUT_MS : GLIDE_MS;
      t = Math.min(1, t + dtMs / ms);
      if (t >= 1) {
        if (house === 'out') house = null;
        return Object.assign(pose, goal);
      }
      if (house === 'in' && spot) {
        enterHouse(spot.place);
        return pose;
      }
      const k = smooth(t);
      pose.x = mix(from.x, goal.x, k);
      pose.y = mix(from.y, goal.y, k);
      pose.z = mix(from.z, goal.z, k);
      pose.facing = from.facing + turnBy(from.facing, goal.facing) * k;
      pose.scale = mix(from.scale, goal.scale, k);
      return pose;
    },
    clip(state) {
      if (house === null) return rest?.[state] ?? null;
      // 지붕이 낮아 드나들 때는 납작 엎드리고, 안에서는 무엇을 하든 엎드린 채다
      if (t < (house === 'in' ? HOUSE.turnAt : 0.75)) return 'hide';
      if (house === 'out') return null;
      return state === 'nap' ? 'nap' : 'peek';
    },
  };
}
