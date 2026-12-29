import { CLONE_TUNING, type CloneInput } from '@psv/shared';
import { describe, expect, test } from 'vitest';
import { CLONE_STILL, cloneTicks, createCloneMotion, stepCloneMotion } from './motion';
import { TEST_MAP as map } from './testMap';

const { tickMs, move, punch, bugeo } = CLONE_TUNING;
const MIDDLE = { x: 20, z: 15 };
const press = (input: Partial<CloneInput>): CloneInput => ({ ...CLONE_STILL, ...input });

describe('걸음', () => {
  test('조이스틱을 살짝 밀어도 끝까지 밀어도 같은 속도로 걷는다', () => {
    const step = (move.walkSpeed * tickMs) / 1000;
    for (const input of [{ x: 1 }, { x: 0.2 }, { x: 0.7, z: 0.7 }, { x: -0.1, z: 0.3 }]) {
      const m = createCloneMotion(MIDDLE, 0);
      stepCloneMotion(map, m, press(input));
      expect(Math.hypot(m.x - MIDDLE.x, m.z - MIDDLE.z)).toBeCloseTo(step);
      expect(m.action).toBe('walk');
    }
  });

  test('북어를 먹을수록 달리기만 느려지고, 세 개면 달리지 못한다', () => {
    const speeds = [0, 1, 2, 3].map((eaten) => {
      const m = { ...createCloneMotion(MIDDLE, 0), eaten };
      stepCloneMotion(map, m, press({ x: 1, run: true }));
      return { action: m.action, speed: ((m.x - MIDDLE.x) * 1000) / tickMs };
    });
    expect(speeds.map((s) => s.action)).toEqual(['run', 'run', 'run', 'walk']);
    for (let i = 1; i < speeds.length; i++)
      expect(speeds[i]!.speed).toBeLessThan(speeds[i - 1]!.speed);
    expect(speeds[3]!.speed).toBeCloseTo(move.walkSpeed);
  });

  test('손을 떼면 그 자리에 선다', () => {
    const m = createCloneMotion(MIDDLE, 0);
    stepCloneMotion(map, m, press({ x: 1 }));
    const { x, z } = m;
    stepCloneMotion(map, m, CLONE_STILL);
    expect(m).toMatchObject({ x, z, action: 'idle' });
  });
});

describe('방향 눈금', () => {
  const notch = (Math.PI * 2) / move.directions;
  const push = (angle: number, strength = 1) =>
    press({ x: Math.sin(angle) * strength, z: Math.cos(angle) * strength });
  /** 틱마다 민 각도를 받아 걸은 자취 */
  function walk(angles: readonly number[]) {
    const m = createCloneMotion(MIDDLE, 0);
    return angles.map((angle) => {
      stepCloneMotion(map, m, push(angle));
      return { x: m.x, z: m.z, ry: m.ry };
    });
  }

  test('한 눈금이 안 되는 손떨림은 자취에 남지 않는다', () => {
    const base = 10 * notch;
    const shaky = [0, 0.9, -0.9, 0.4, -0.6, 0.95, 0].map((k) => base + k * notch);
    expect(walk(shaky)).toEqual(walk(shaky.map(() => base)));
  });

  test('한 번에 꺾든 엄지로 끌어 꺾든 자취가 같다', () => {
    const turn = 24 * notch;
    const rest = Array<number>(12).fill(turn);
    const instant = walk([0, 0, turn, turn, ...rest]);
    for (const [first, second] of [
      [0.3, 0.8],
      [0.5, 1],
      [0.25, 0.7],
    ] as const)
      expect(walk([0, 0, turn * first, turn * second, ...rest])).toEqual(instant);
  });

  test('서 있다가는 바로 그쪽으로 걷고, 걷다가 뒤로 도는 데는 0.6초가 안 걸린다', () => {
    const m = createCloneMotion(MIDDLE, 0);
    stepCloneMotion(map, m, push(Math.PI / 2));
    expect(m.x).toBeGreaterThan(MIDDLE.x);
    expect(m.z).toBeCloseTo(MIDDLE.z);
    let ticks = 0;
    for (let { x } = m; m.x >= x || ticks === 0; ticks++) {
      x = m.x;
      stepCloneMotion(map, m, push(-Math.PI / 2));
    }
    while (Math.abs(Math.sin((m.dir ?? 0) * notch) + 1) > 0.01) {
      stepCloneMotion(map, m, push(-Math.PI / 2));
      ticks++;
    }
    expect(ticks * tickMs).toBeLessThan(600);
  });
});

describe('냥펀치와 스턴', () => {
  test('휘두르는 동안 움직이지 못하고, 기다린 뒤에야 다시 때린다', () => {
    const m = createCloneMotion(MIDDLE, 0);
    const punches: number[] = [];
    let stood = 0;
    for (let t = 0; t <= cloneTicks(punch.cooldownMs); t++) {
      const { x } = m;
      if (stepCloneMotion(map, m, press({ x: 1, act: 'punch' })) === 'punch') punches.push(t);
      if (m.action === 'punch' && t < cloneTicks(punch.cooldownMs)) stood++;
      expect(m.x === x).toBe(m.action === 'punch');
    }
    expect(punches).toEqual([0, cloneTicks(punch.cooldownMs)]);
    expect(stood).toBe(cloneTicks(punch.swingMs));
  });

  test('분신을 맞히면 끝까지 휘두른 다음에 굳는다', () => {
    const m = createCloneMotion(MIDDLE, 0);
    stepCloneMotion(map, m, press({ act: 'punch' }));
    m.willStun = true;
    const seen = [m.action];
    while (m.action !== 'walk') {
      stepCloneMotion(map, m, press({ x: 1 }));
      seen.push(m.action);
    }
    expect(seen).toEqual([
      ...Array<string>(cloneTicks(punch.swingMs)).fill('punch'),
      ...Array<string>(cloneTicks(punch.stunMs)).fill('stun'),
      'walk',
    ]);
    expect(m.willStun).toBe(false);
  });

  test('굳은 동안은 아무것도 못 하고, 풀리는 틱에 바로 움직인다', () => {
    const ticks = cloneTicks(punch.stunMs);
    const m = createCloneMotion(MIDDLE, 0);
    Object.assign(m, { action: 'stun', left: ticks });
    for (let i = 1; i < ticks; i++) {
      expect(stepCloneMotion(map, m, press({ x: 1, act: 'punch' }))).toBeNull();
      expect(m).toMatchObject({ ...MIDDLE, action: 'stun' });
    }
    stepCloneMotion(map, m, press({ x: 1 }));
    expect(m.action).toBe('walk');
  });

  test('꺼지는 중에는 입력을 듣지 않는다', () => {
    const m = createCloneMotion(MIDDLE, 0);
    Object.assign(m, { action: 'hiss', left: 2 });
    for (let i = 0; i < 4; i++) stepCloneMotion(map, m, press({ x: 1, act: 'loaf' }));
    expect(m).toMatchObject({ ...MIDDLE, action: 'hiss', left: 0 });
  });
});

describe('쉬는 동작', () => {
  test('그루밍·식빵은 이어지다가 다시 누르거나 움직이면 풀린다', () => {
    for (const act of ['groom', 'loaf'] as const) {
      const m = createCloneMotion(MIDDLE, 0);
      stepCloneMotion(map, m, press({ act }));
      for (let i = 0; i < 100; i++) stepCloneMotion(map, m, CLONE_STILL);
      expect(m.action).toBe(act);
      stepCloneMotion(map, m, press({ act }));
      expect(m.action).toBe('idle');
      stepCloneMotion(map, m, press({ act }));
      stepCloneMotion(map, m, press({ z: 1 }));
      expect(m.action).toBe('walk');
    }
  });
});

describe('북어', () => {
  const nearBowl = { x: map.bowls[0].x + bugeo.reach - 0.1, z: map.bowls[0].z };

  test('그릇을 보며 끝까지 먹으면 한 번만 ate', () => {
    const m = createCloneMotion(nearBowl, 0);
    const results = Array.from({ length: cloneTicks(bugeo.eatMs) + 1 }, () =>
      stepCloneMotion(map, m, m.left > 0 ? CLONE_STILL : press({ act: 'eat' })),
    );
    expect(results.indexOf('ate')).toBe(cloneTicks(bugeo.eatMs));
    expect(m.action).toBe('idle');
    expect(m.ry).toBeCloseTo(-Math.PI / 2);
  });

  test('먹는 중에 또 눌러도 처음부터 다시 세지 않고, 움직이면 취소된다', () => {
    const m = createCloneMotion(nearBowl, 0);
    stepCloneMotion(map, m, press({ act: 'eat' }));
    const { left } = m;
    stepCloneMotion(map, m, press({ act: 'eat' }));
    expect(m.left).toBe(left - 1);
    stepCloneMotion(map, m, press({ x: 1 }));
    expect(m.action).toBe('walk');
    for (let i = 0; i < cloneTicks(bugeo.eatMs); i++)
      expect(stepCloneMotion(map, m, CLONE_STILL)).toBeNull();
  });

  test('그릇에서 멀면 먹지 못한다', () => {
    const m = createCloneMotion(MIDDLE, 0);
    stepCloneMotion(map, m, press({ act: 'eat' }));
    expect(m.action).toBe('idle');
  });
});
