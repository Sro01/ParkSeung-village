import { ICE_SPEED_FACTOR, MAPS, PLAYER_WALK_SPEED, type Vec2 } from '@psv/shared';
import { describe, expect, it } from 'vitest';
import { walkSpeed } from './chase';
import { bumpGlide, createGlide, glideInAir, onIce, stepGlide, type Glide } from './ice';

const TOP = PLAYER_WALK_SPEED * ICE_SPEED_FACTOR;
const EAST = { x: 1, z: 0 };
const SOUTH = { x: 0, z: 1 };
const NONE = { x: 0, z: 0 };

const speedOf = (g: Glide) => Math.hypot(g.vx, g.vz);

/** ms 동안 입력을 준다 */
function run(g: Glide, at: Vec2, dir: Vec2, ms: number, ice: boolean, frame = 1000 / 60) {
  const step = { x: 0, z: 0 };
  for (let i = 0; i < Math.round(ms / frame); i++) {
    stepGlide(g, dir, walkSpeed(false, false, ice), ice, frame, step);
    at.x += step.x;
    at.z += step.z;
  }
}

const topSpeed = (): Glide => ({ vx: TOP, vz: 0, sliding: true });

describe('빙판', () => {
  it('밀면 천천히 속도가 붙어 걷기보다 조금 빨라진다', () => {
    const [g, at] = [createGlide(), { x: 0, z: 0 }];
    run(g, at, EAST, 200, true);
    expect(speedOf(g)).toBeLessThan(PLAYER_WALK_SPEED / 2);
    run(g, at, EAST, 2800, true);
    expect(speedOf(g) / PLAYER_WALK_SPEED).toBeCloseTo(ICE_SPEED_FACTOR, 1);
    expect(speedOf(g)).toBeLessThanOrEqual(TOP);
  });

  it('놓으면 2~3m 미끄러지다 완전히 선다', () => {
    const [g, at] = [topSpeed(), { x: 0, z: 0 }];
    run(g, at, NONE, 3000, true);
    expect(at.x).toBeGreaterThan(2);
    expect(at.x).toBeLessThan(3);
    expect(speedOf(g)).toBe(0);
  });

  it('옆으로 틀면 가던 쪽으로 흐르며 돌지만 1.5초면 그 방향으로 간다', () => {
    const [g, at] = [topSpeed(), { x: 0, z: 0 }];
    run(g, at, SOUTH, 300, true);
    expect(g.vx).toBeGreaterThan(g.vz * 0.8);
    run(g, at, SOUTH, 1200, true);
    expect(g.vx).toBeLessThan(0.4);
    expect(g.vz).toBeGreaterThan(PLAYER_WALK_SPEED);
    expect(at.x).toBeLessThan(4);
  });

  it('살짝 밀면 살살 간다', () => {
    const g = createGlide();
    run(g, { x: 0, z: 0 }, { x: 0.3, z: 0 }, 3000, true);
    expect(speedOf(g)).toBeCloseTo(TOP * 0.3, 1);
  });

  it('30·60·120Hz에서 같은 자리에 닿는다', () => {
    const ends = [30, 60, 120].map((hz) => {
      const [g, at] = [createGlide(), { x: 0, z: 0 }];
      const frame = 1000 / hz;
      run(g, at, EAST, 1200, true, frame);
      run(g, at, SOUTH, 500, true, frame);
      run(g, at, { x: -0.5, z: 0.5 }, 700, true, frame);
      run(g, at, NONE, 2000, true, frame);
      return at;
    });
    for (const end of ends) {
      expect(Math.abs(end.x - ends[1]!.x)).toBeLessThan(0.02);
      expect(Math.abs(end.z - ends[1]!.z)).toBeLessThan(0.02);
    }
  });

  it('빙판을 벗어나면 0.4초 안에 보통 걸음이고, 손을 놓았으면 1m 안에 선다', () => {
    const [g, at] = [topSpeed(), { x: 0, z: 0 }];
    run(g, at, EAST, 100, false);
    expect(g.vx).toBeLessThan(TOP);
    expect(g.vx).toBeGreaterThanOrEqual(PLAYER_WALK_SPEED);
    run(g, at, EAST, 300, false);
    expect(g).toEqual({ vx: PLAYER_WALK_SPEED, vz: 0, sliding: false });

    const [stopped, spot] = [topSpeed(), { x: 0, z: 0 }];
    run(stopped, spot, NONE, 500, false);
    expect(speedOf(stopped)).toBe(0);
    expect(spot.x).toBeLessThan(1);
  });

  it('빙판이 아니면 바로 걷고 바로 선다', () => {
    const g = createGlide();
    expect(stepGlide(g, { x: 3, z: 0 }, 6, false, 100, { x: 0, z: 0 }).x).toBeCloseTo(0.6);
    expect(stepGlide(g, NONE, 6, false, 100, { x: 0, z: 0 })).toEqual({ x: 0, z: 0 });
  });

  it('얼음 여부는 맨 위에 깔린 바닥으로 본다', () => {
    const rect = { min: { x: 0, z: 0 }, max: { x: 2, z: 2 } };
    const at = { x: 1, z: 1 };
    const [ice, snow] = [
      { kind: 'ice', ...rect },
      { kind: 'snow', ...rect },
    ] as const;
    expect(onIce({ surfaces: [snow, ice] }, at)).toBe(true);
    expect(onIce({ surfaces: [ice, snow] }, at)).toBe(false);
    expect(onIce(MAPS.parkseung, MAPS.parkseung.spawn)).toBe(false);
  });
});

describe('부딪힘', () => {
  it('막은 면으로 파고드는 속도만 없어진다', () => {
    const g: Glide = { vx: 3, vz: 4, sliding: true };
    bumpGlide(g, { x: 0.05, z: 0.07 }, 0.05, 0);
    expect(g.vx).toBeCloseTo(3);
    expect(g.vz).toBeCloseTo(0);
  });

  it('꼼짝 못 하면 서고, 다 갔으면 그대로다', () => {
    const g: Glide = { vx: 3, vz: 4, sliding: true };
    bumpGlide(g, { x: 0.03, z: 0.04 }, 0.03, 0.04);
    expect(speedOf(g)).toBe(5);
    bumpGlide(g, { x: 0.03, z: 0.04 }, 0, 0);
    expect(speedOf(g)).toBeCloseTo(0);
  });
});

describe('공중', () => {
  const leap = (g: Glide, dir: Vec2, hz = 60) => {
    const at = { x: 0, z: 0 };
    const step = { x: 0, z: 0 };
    for (let i = 0; i < Math.round(0.6 * hz); i++) {
      glideInAir(g, dir, PLAYER_WALK_SPEED, 1000 / hz, step);
      at.x += step.x;
      at.z += step.z;
    }
    return at;
  };
  const running = (): Glide => ({ vx: PLAYER_WALK_SPEED, vz: 0, sliding: false });

  it('밀고 있으면 걷던 속도 그대로이고, 옆으로 틀면 조금 휜다', () => {
    const g = running();
    leap(g, EAST);
    expect(g.vx).toBeCloseTo(PLAYER_WALK_SPEED);
    const turned = leap(running(), SOUTH);
    expect(turned.z).toBeGreaterThan(0.4);
    expect(turned.x).toBeGreaterThan(turned.z);
  });

  it('손을 놓아도 나아가고, 보통 땅에 닿으면 곧 서고 빙판에 닿으면 계속 미끄러진다', () => {
    const [ground, ice] = [running(), running()];
    for (const g of [ground, ice]) {
      expect(leap(g, NONE).x).toBeGreaterThan(PLAYER_WALK_SPEED * 0.6 * 0.75);
      expect(g.vx).toBeGreaterThan(PLAYER_WALK_SPEED * 0.6);
    }
    run(ground, { x: 0, z: 0 }, NONE, 300, false);
    run(ice, { x: 0, z: 0 }, NONE, 300, true);
    expect(speedOf(ground)).toBe(0);
    expect(speedOf(ice)).toBeGreaterThan(1);
  });

  it('30·60·120Hz에서 같은 곳에 닿는다', () => {
    const [a, b, c] = [30, 60, 120].map((hz) => leap(running(), SOUTH, hz));
    for (const other of [b, c]) {
      expect(other?.x).toBeCloseTo(a?.x ?? NaN, 6);
      expect(other?.z).toBeCloseTo(a?.z ?? NaN, 6);
    }
  });
});
