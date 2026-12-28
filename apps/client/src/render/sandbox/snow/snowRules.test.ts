import { bumpGlide, stepGlide, type Glide } from '@psv/game-core';
import type { Snowman } from '@psv/shared';
import { expect, test } from 'vitest';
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
} from './snowRules';

const snowman = (x: number, z: number, balls = [0.5]): Snowman => ({
  id: `${x},${z}`,
  x,
  z,
  ry: 0,
  balls,
  builders: [],
  owners: [],
  face: '',
  hat: '',
  scarf: '',
  arms: '',
});
const anywhere = () => true;

test.each([
  ['빈손', {}, [true, true, true]],
  ['불 곁이면 겨누기만', { warm: true }, [true, false, true]],
  ['굴리는 중이면 그만하기만', { roll: 0.3 }, [false, false, true]],
  ['핫초코를 들면 굴리기만', { treat: 'cocoa' }, [false, false, true]],
  ['마시멜로를 들면 아무것도', { treat: 'marshmallow' }, [false, false, false]],
  ['쫓기면 던지기만', { chased: true }, [true, true, false]],
  ['앉거나 얼면 아무것도', { free: false }, [false, false, false]],
])('손의 사정 → [겨누기, 던지기, 굴리기]: %s', (_, patch, can) => {
  const hands = { free: true, chased: false, roll: 0, treat: '', warm: false, ...patch };
  expect([canAimSnow(hands), canThrowSnow(hands), canRollSnow(hands)]).toEqual(can);
});

test('눈덩이는 세 개까지 쥐고, 던진 뒤 하나씩 이어서 채워진다', () => {
  let p = FULL_POUCH;
  for (const t of [0, 100, 200]) p = takeSnowball(p, t)!;
  expect(p.count).toBe(0);
  expect(takeSnowball(p, 300)).toBeNull();
  expect(refillPouch(p, 900)).toBe(p);
  expect(refillPouch(p, 960).count).toBe(1);
  // 채워지던 시간은 새로 던져도 이어진다
  expect(p.refillAt).toBe(950);
  // 화면이 멈췄다 돌아와도 한 번에 따라잡는다
  expect(refillPouch(p, 60_000)).toEqual(FULL_POUCH);
});

test('눈사람은 뚫지 못하고 겉면을 따라 미끄러진다', () => {
  const next = { x: 0.1, z: 0.4 };
  blockBySnowmen({ x: 0.1, z: 1 }, next, [snowman(0, 0)], anywhere);
  expect(Math.hypot(next.x, next.z)).toBeCloseTo(0.7, 5);
  expect(next.x).toBeGreaterThan(0.1);
  // 밀려난 곳이 벽이면 닿기 전 자리에 선다
  const stuck = { x: 0.1, z: 0.4 };
  blockBySnowmen({ x: 0.1, z: 1 }, stuck, [snowman(0, 0)], () => false);
  expect(stuck.x).toBe(0.1);
  expect(stuck.z).toBeCloseTo(0.8);
});

test('12fps로 달려도 작은 눈사람을 뚫지 못하고, 밀려난 길이 벽이면 그 앞에 선다', () => {
  const small = { ...snowman(0, 0), balls: [0.3] };
  const wall = (_x: number, z: number) => z > 0.2;
  for (const stands of [anywhere, wall])
    for (let x = -0.45; x <= 0.45; x += 0.05)
      for (let start = 0.6; start < 1.3; start += 0.07) {
        let at = { x, z: start };
        for (let i = 0; i < 6; i++) {
          const next = { x: at.x, z: at.z - 8.7 / 12 };
          // 벽까지는 moveBody가 막아 준다
          if (stands === wall) next.z = Math.max(next.z, 0.21);
          blockBySnowmen(at, next, [small], stands);
          // 이 걸음의 선분이 덩이 안쪽을 지나지 않는다
          for (let k = 0; k <= 1; k += 0.05)
            expect(
              Math.hypot(at.x + (next.x - at.x) * k, at.z + (next.z - at.z) * k),
            ).toBeGreaterThan(0.3);
          expect(stands(next.x, next.z)).toBe(true);
          at = next;
        }
      }
});

test('눈사람과 겹쳐 서 있어도 바깥으로는 걸어 나온다', () => {
  const out = { x: 0, z: 0.4 };
  blockBySnowmen({ x: 0, z: 0.3 }, out, [snowman(0, 0)], () => false);
  expect(out).toEqual({ x: 0, z: 0.4 });
  const center = { x: 0.05, z: 0 };
  blockBySnowmen({ x: 0, z: 0 }, center, [snowman(0, 0)], () => false);
  expect(center).toEqual({ x: 0.05, z: 0 });
});

test('빙판에서 눈사람에 비껴 부딪히면 떨지 않고 겉면을 돌아 지나간다', () => {
  const glide: Glide = { vx: 0, vz: -7, sliding: true };
  let at = { x: 0.2, z: 3 };
  for (let i = 0; i < 120; i++) {
    const step = stepGlide(glide, { x: 0, z: -1 }, 7.5, true, 1000 / 60, { x: 0, z: 0 });
    const next = { x: at.x + step.x, z: at.z + step.z };
    blockBySnowmen(at, next, [snowman(0, 0)], anywhere);
    bumpGlide(glide, step, next.x - at.x, next.z - at.z);
    expect(Math.hypot(next.x, next.z)).toBeGreaterThan(0.69);
    expect(next.z).toBeLessThanOrEqual(at.z);
    expect(next.x).toBeGreaterThanOrEqual(at.x - 1e-9);
    at = next;
  }
  expect(at.z).toBeLessThan(-2);
});

test('꾸밀 때 카메라는 앞면을 보되 앞에 선 나를 비켜 간다', () => {
  const s = snowman(0, 0);
  const gapTo = (x: number, z: number) => Math.abs(Math.atan2(x, z) - decorateYaw(s, { x, z }));
  expect(decorateYaw(s, { x: 0, z: -1 })).toBeCloseTo(0, 5);
  for (const [x, z] of [
    [0, 1],
    [0.3, 1],
    [-0.3, 1],
  ] as const) {
    expect(gapTo(x, z)).toBeGreaterThanOrEqual(0.69);
    expect(Math.abs(decorateYaw(s, { x, z }))).toBeLessThanOrEqual(0.71);
  }
});

test('손이 닿는 것 가운데 조건에 맞는 가장 가까운 눈사람', () => {
  const small = snowman(0, 1);
  const big = snowman(0, -2, [0.5, 0.4]);
  const twoTiers = (s: Snowman) => s.balls.length >= 2;
  expect(snowmanNear({ x: 0, z: 0 }, [small, big], anywhere)).toBe(small);
  expect(snowmanNear({ x: 0, z: 0 }, [small, big], twoTiers)).toBe(big);
  expect(snowmanNear({ x: 0, z: 1 }, [big], twoTiers)).toBeNull();
});
