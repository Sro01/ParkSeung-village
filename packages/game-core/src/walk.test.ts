import { CHASE_SPEED_FACTOR, MAPS, PLAYER_WALK_SPEED, isWalkable, type Vec2 } from '@psv/shared';
import { describe, expect, it } from 'vitest';
import { bumpGlide, createGlide, stepGlide } from './ice';
import { canStand, moveBody, stepPlayer, turnToward } from './walk';

const map = MAPS.parkseung;

function walk(from: Vec2, dir: Vec2, ms: number, speed = PLAYER_WALK_SPEED, frame = 16): Vec2 {
  let p = { ...from };
  for (let t = 0; t < ms; t += frame) p = stepPlayer(map, p, dir, speed, frame, { x: 0, z: 0 });
  return p;
}

describe('stepPlayer', () => {
  it('걷기 속도로 움직인다(1초 = 걷기 속도만큼)', () => {
    const p = walk({ x: 20, z: 20 }, { x: 1, z: 0 }, 1000);
    expect(p.x).toBeCloseTo(20 + PLAYER_WALK_SPEED, 0);
    expect(p.z).toBeCloseTo(20);
  });

  it('대각선 입력도 속도는 같다(길이 1로 자름)', () => {
    const p = walk({ x: 30, z: 20 }, { x: 1, z: 1 }, 500);
    expect(Math.hypot(p.x - 30, p.z - 20)).toBeCloseTo(PLAYER_WALK_SPEED / 2, 0);
  });

  it('쫓기는 중이면 느리다', () => {
    const p = walk({ x: 20, z: 20 }, { x: 1, z: 0 }, 1000, PLAYER_WALK_SPEED * CHASE_SPEED_FACTOR);
    expect(p.x - 20).toBeCloseTo(PLAYER_WALK_SPEED * CHASE_SPEED_FACTOR, 0);
  });

  it('dt 0이나 입력 0이면 그대로', () => {
    expect(stepPlayer(map, { x: 20, z: 20 }, { x: 1, z: 0 }, 4, 0, { x: 0, z: 0 })).toEqual({
      x: 20,
      z: 20,
    });
    expect(stepPlayer(map, { x: 20, z: 20 }, { x: 0, z: 0 }, 4, 16, { x: 0, z: 0 })).toEqual({
      x: 20,
      z: 20,
    });
  });

  it('벽(맵 가장자리)을 뚫지 않는다', () => {
    const p = walk({ x: 2.5, z: 20 }, { x: -1, z: 0 }, 3000);
    expect(p.x).toBeGreaterThanOrEqual(1);
    expect(isWalkable(map, p)).toBe(true);
  });

  it('긴 시간 걸어도 막힌 칸에 들어가지 않는다(집 벽)', () => {
    // 북쪽 첫 집(x 11~17, z 4~10) 쪽으로 정면 돌진
    const p = walk({ x: 14.5, z: 12.5 }, { x: 0, z: -1 }, 3000);
    expect(canStand(map, p.x, p.z)).toBe(true);
    expect(p.z).toBeGreaterThan(10);
  });

  it('벽에 비스듬히 부딪히면 벽을 따라 미끄러진다', () => {
    // 북쪽 가장자리(z=1 아래가 막힘)를 향해 북동으로: z는 멈추고 x는 계속 간다
    const from = { x: 40.5, z: 1.6 };
    const p = walk(from, { x: 0.7071, z: -0.7071 }, 1000);
    expect(p.z).toBeGreaterThanOrEqual(1);
    expect(p.x - from.x).toBeGreaterThan(2);
  });
});

describe('빙판에서 부딪히기', () => {
  /** 씬이 프레임마다 하는 순서로 빙판을 달린다 */
  function slide(from: Vec2, dir: Vec2, ms: number, frame = 16) {
    const glide = createGlide();
    const path = [from];
    for (let t = 0; t < ms; t += frame) {
      const at = path.at(-1)!;
      const step = stepGlide(glide, dir, 7.5, true, frame, { x: 0, z: 0 });
      const next = moveBody(map, at, step, { x: 0, z: 0 });
      bumpGlide(glide, step, next.x - at.x, next.z - at.z);
      path.push(next);
    }
    return path;
  }

  it('비스듬히 부딪히면 떨지 않고 벽을 따라 계속 빨라진다', () => {
    const from = { x: 30.5, z: 2.6 };
    const path = slide(from, { x: 0.7071, z: -0.7071 }, 1500);
    path.slice(1).forEach((p, i) => {
      expect(canStand(map, p.x, p.z)).toBe(true);
      expect(p.z).toBeLessThanOrEqual(path[i]!.z);
      expect(p.x).toBeGreaterThan(path[i]!.x);
    });
    const end = path.at(-1)!;
    expect(end.z).toBeLessThan(1.3);
    // 벽에 닿지 않은 쪽 속도는 벽이 없을 때와 같다
    expect(end.x).toBeCloseTo(
      slide({ x: 30.5, z: 20 }, { x: 0.7071, z: 0.7071 }, 1500).at(-1)!.x,
      3,
    );
  });

  it('정면으로 부딪히면 그 자리에 서 있는다', () => {
    const last = slide({ x: 14.5, z: 13.5 }, { x: 0, z: -1 }, 3000)
      .slice(-60)
      .map((p) => p.z);
    expect(last.at(-1)).toBeGreaterThan(10);
    expect(Math.max(...last) - Math.min(...last)).toBeLessThan(0.01);
  });
});

describe('turnToward', () => {
  it('목표 방향으로 돌고 k = 1이면 도착한다', () => {
    expect(turnToward(0, 1, 0.5)).toBeCloseTo(0.5);
    expect(turnToward(0, 1, 1)).toBeCloseTo(1);
  });

  it('최단 방향으로 돈다(π 경계를 넘어)', () => {
    const r = turnToward(3, -3, 1);
    expect(Math.cos(r)).toBeCloseTo(Math.cos(-3));
    expect(Math.sin(r)).toBeCloseTo(Math.sin(-3));
  });

  it('한쪽으로 계속 돌아도 [-π, π]를 벗어나지 않는다(서버가 ±2π 밖의 move를 버린다)', () => {
    let ry = 0;
    for (let i = 0; i < 400; i++) {
      ry = turnToward(ry, ry + 1, 0.9);
      expect(Math.abs(ry)).toBeLessThanOrEqual(Math.PI + 1e-9);
    }
  });
});
