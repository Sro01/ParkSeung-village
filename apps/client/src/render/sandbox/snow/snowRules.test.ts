import { bumpGlide, stepGlide, type Glide } from '@psv/game-core';
import type { Snowman } from '@psv/shared';
import { expect, test } from 'vitest';
import {
  blockBySnowmen,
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
  // 밀려난 곳이 벽이면 제자리
  const stuck = { x: 0.1, z: 0.4 };
  blockBySnowmen({ x: 0.1, z: 1 }, stuck, [snowman(0, 0)], () => false);
  expect(stuck).toEqual({ x: 0.1, z: 1 });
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
