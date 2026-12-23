import { guestSpotByKey, type GuestSpot } from '@psv/game-core';
import type { CatStateName, PlacedFurniture } from '@psv/shared';
import { expect, it } from 'vitest';
import { createGuestMotion, type CatPose } from './guestMotion';

const spotOf = (id: string): GuestSpot => {
  const item: PlacedFurniture = { id, x: 5, z: 4, rot: 0 };
  const spot = guestSpotByKey([item], `${id}:0`);
  if (!spot) throw new Error(`${id} 자리가 없다`);
  return spot;
};
const liveAt = (s: GuestSpot): CatPose => ({
  x: s.at.x,
  y: s.act === 'rest' ? s.place.y : 0,
  z: s.at.z,
  facing: s.ry,
  scale: 1.5,
});

/** ms 동안 흘려 보내며 한 프레임에 옮겨 간 가장 큰 거리를 잰다 */
function run(
  m: ReturnType<typeof createGuestMotion>,
  live: CatPose,
  state: CatStateName,
  ms: number,
) {
  let pose = { ...m.update(live, state, 0) };
  let step = 0;
  for (let t = 0; t < ms; t += 16) {
    const next = { ...m.update(live, state, 16) };
    step = Math.max(step, Math.hypot(next.x - pose.x, next.y - pose.y, next.z - pose.z));
    pose = next;
  }
  return { pose, step };
}

it('숨숨집: 튀지 않고 들어가 밖을 보며 엎드리고, 떠나면 납작한 채 나와 서버 위치로 돌아온다', () => {
  const spot = spotOf('furn_cat_house');
  const live = liveAt(spot);
  const m = createGuestMotion();
  run(m, live, 'wander', 100);
  m.set(spot);
  m.update(live, 'loaf', 16);
  expect(m.clip('loaf')).toBe('hide');
  const inside = run(m, live, 'loaf', 1500);
  expect(inside.step).toBeLessThan(0.08);
  expect(inside.pose.y).toBe(spot.place.y);
  expect(Math.abs(inside.pose.z - spot.place.z)).toBeLessThan(0.2);
  expect(Math.cos(inside.pose.facing - spot.ry)).toBeCloseTo(1);
  // 서서 하는 반응도 지붕 아래에서는 엎드린 채다
  expect(m.clip('reactPet')).toBe('peek');
  expect(m.clip('nap')).toBe('nap');

  m.set(null);
  m.update(live, 'wander', 16);
  expect(m.clip('wander')).toBe('hide');
  const out = run(m, live, 'wander', 1000);
  expect(out.step).toBeLessThan(0.08);
  expect(out.pose).toEqual(live);
  expect(m.clip('wander')).toBeNull();
});

it('스크래처: 긁을 때만 기둥에 붙고, 쓰다듬기에 반응할 때는 떨어져 선다', () => {
  const spot = spotOf('furn_scratcher');
  const live = liveAt(spot);
  const m = createGuestMotion();
  run(m, live, 'idle', 100);
  m.set(spot);
  const scratching = run(m, live, 'scratch', 1000).pose;
  expect(scratching).toMatchObject({ x: spot.place.x, z: spot.place.z, facing: spot.ry });
  const petted = run(m, live, 'reactPet', 1000).pose;
  expect(petted).toMatchObject({ x: spot.at.x, z: spot.at.z });
});

it('소파에서는 등받이에서 떨어지게 앞으로 당겨 앉고, 처음부터 자리에 있던 씅질이는 바로 거기 있다', () => {
  const spot = spotOf('furn_sofa');
  const m = createGuestMotion();
  m.set(spot);
  const pose = m.update({ ...liveAt(spot), facing: 2 }, 'loaf', 0);
  expect(pose.y).toBe(spot.place.y);
  expect(pose.z).toBeGreaterThan(spot.place.z + 0.1);
  expect(pose.facing).toBe(spot.ry);
});

it('쉬는 동안에는 서 있지 않는다: 침대에서는 눕고 나머지 가구에서는 앉으며, 반응 상태의 클립은 그대로 둔다', () => {
  const resting = ['idle', 'loaf', 'nap', 'bellyUp', 'groom', 'lickNose'] as const;
  const clipsOn = (id: string) => {
    const m = createGuestMotion();
    m.set(spotOf(id));
    m.update(liveAt(spotOf(id)), 'idle', 0);
    for (const s of ['reactPat', 'reactPet', 'purr', 'eat'] as const) {
      expect(m.clip(s), `${id} ${s}`).toBeNull();
    }
    return resting.map((s) => m.clip(s) ?? s);
  };
  expect(clipsOn('furn_bed')).toEqual(['lie', 'lie', 'curl', 'lie', 'lie', 'lie']);
  for (const id of [
    'furn_sofa',
    'furn_chair',
    'furn_cushion',
    'furn_low_table',
    'furn_cat_tower',
  ]) {
    expect(clipsOn(id), id).toEqual(['sit', 'sit', 'sit', 'sit', 'groom', 'lickNose']);
  }
});
