import { flightEnd, isWarm, snowObstacles, throwPath, type SnowballPath } from '@psv/game-core';
import {
  CHANNEL_CAPACITY,
  groundHeight,
  isWalkable,
  MAPS,
  SNOWBALL_MAX,
  SNOWBALL_REFILL_MS,
  type Vec2,
} from '@psv/shared';
import { describe, expect, test, vi } from 'vitest';
import type { SnowPuffs } from './snowPuffs';
import { BALL_PARTS, createSnowballs, type Snowballs } from './snowballs';

const map = MAPS.xmas;
const obstacles = snowObstacles(map);
const FRAME_MS = 1000 / 60;

function setup() {
  const bursts = vi.fn<(at: Vec2) => void>();
  const puff = vi.fn();
  const puffs = { burst: puff } as unknown as SnowPuffs;
  return { balls: createSnowballs(map, obstacles, puffs, bursts), bursts, puff };
}

/** 화면에 보이는 눈덩이 수 */
const shown = ({ mesh }: Snowballs) => (mesh.visible ? mesh.count / BALL_PARTS : 0);

const pathFrom = (at: Vec2, ry: number, lift: number) =>
  throwPath({ ...at, y: groundHeight(map, at) }, ry, lift);

/** 걸어 다닐 수 있고 손에서 벽에 막히지 않는 던지기: 맵 전체에서 고르게, 오래 나는 것부터 */
function longThrows(count: number): { at: Vec2; path: SnowballPath; sec: number }[] {
  const throws = [];
  for (let z = 1.5; z < map.depthCells; z++)
    for (let x = 1.5; x < map.widthCells; x++) {
      const at = { x, z };
      if (!isWalkable(map, at) || isWarm(map, at)) continue;
      for (const ry of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
        const path = pathFrom(at, ry, 1);
        throws.push({ at, path, sec: flightEnd(map, obstacles, path, path).t });
      }
    }
  return throws.sort((a, b) => b.sec - a.sec).slice(0, count);
}

test('20명이 쥔 것을 한꺼번에 던지고 쉬지 않고 던져도 나는 공이 사라지지 않고, 한 번씩만 터진다', () => {
  const { balls, bursts } = setup();
  const throwers = longThrows(CHANNEL_CAPACITY);
  const flying: number[] = [];
  let thrown = 0;
  let most = 0;
  const launch = (now: number) => {
    for (const { path, sec } of throwers) {
      balls.thrown({ id: ++thrown, from: 'other', ...path }, false, now);
      flying.push(now + sec * 1000);
    }
  };
  for (let i = 1; i < SNOWBALL_MAX; i++) launch(0);
  let nextAt = 0;
  for (let now = 0; now < 8_000; now += FRAME_MS) {
    if (now >= nextAt && now < 5_000) {
      launch(now);
      nextAt += SNOWBALL_REFILL_MS;
    }
    balls.update(FRAME_MS, now, []);
    const up = flying.filter((until) => now < until).length;
    most = Math.max(most, up);
    expect(shown(balls)).toBe(up);
  }
  // 예전 상한(24)으로는 담기지 않는 상황이다
  expect(most).toBeGreaterThan(24);
  expect(bursts).toHaveBeenCalledTimes(thrown);
});

describe('터진 뒤 늦게 온 알림', () => {
  const { at, path, sec } = longThrows(1)[0]!;
  const landed = sec * 1000 + 1;
  const hit = { id: 1, x: 1, y: 1, z: 1, target: '', froze: false };

  test('땅에 닿아 터진 공을 가리키는 hit은 두 번 터뜨리지 않는다', () => {
    const { balls, bursts } = setup();
    balls.thrown({ id: 1, from: 'other', ...path }, false, 0);
    balls.update(FRAME_MS, landed, []);
    balls.hit(hit);
    balls.hit(hit);
    expect(bursts).toHaveBeenCalledTimes(1);
  });

  test('사람에게 맞아 hit으로 터진 공은 날던 길 끝에서 다시 터지지 않는다', () => {
    const { balls, bursts } = setup();
    balls.thrown({ id: 1, from: 'other', ...path }, false, 0);
    balls.update(FRAME_MS, 100, []);
    balls.hit({ ...hit, target: 'me' });
    balls.update(FRAME_MS, landed, []);
    expect([bursts.mock.calls.length, shown(balls)]).toEqual([1, 0]);
  });

  test('서버 답보다 먼저 터진 내 공은 답과 짝지어 빠지고, 다시 날거나 터지지 않는다', () => {
    const { balls, bursts } = setup();
    balls.throwMine(at, path, 0);
    balls.update(FRAME_MS, landed, []);
    balls.thrown({ id: 1, from: 'me', ...path }, true, landed);
    balls.hit(hit);
    balls.update(FRAME_MS, landed + FRAME_MS, []);
    expect([bursts.mock.calls.length, shown(balls)]).toEqual([1, 0]);
    // 다음에 던진 것은 앞의 것과 엮이지 않는다
    balls.throwMine(at, path, landed + 100);
    balls.thrown({ id: 2, from: 'me', ...path }, true, landed + 200);
    balls.update(FRAME_MS, landed + 200, []);
    expect(shown(balls)).toBe(1);
    balls.hit({ ...hit, id: 2 });
    expect(bursts).toHaveBeenCalledTimes(2);
  });
});

test('가장 오래 나는 던지기도 상한을 정한 시간(2.2초)보다 짧다', () => {
  expect(longThrows(1)[0]!.sec).toBeLessThan(2.2);
});

describe('탭을 가렸다가 돌아왔을 때', () => {
  const throwers = longThrows(4);
  const EVERY_MS = 950;
  /** from부터 40초쯤 화면은 멈추고 소켓만 받는 동안 네 명이 계속 던진다. 마지막 던지기 0.5초 뒤에 돌아온다 */
  const hide = (balls: Snowballs, from = 0) => {
    let now = from;
    for (let id = 100; id < 100 + 42 * throwers.length; now += EVERY_MS)
      for (const { path } of throwers)
        balls.thrown({ id: id++, from: 'other', ...path }, false, now);
    const back = now - EVERY_MS + 500;
    const flying = throwers.flatMap(({ sec }) =>
      [500, 500 + EVERY_MS, 500 + EVERY_MS * 2].filter((flown) => flown < sec * 1000),
    ).length;
    return { back, flying };
  };

  test('그동안 떨어진 것은 소리·가루 없이 빠지고, 날고 있던 것은 끝까지 날아 한 번씩 터진다', () => {
    const { balls, bursts, puff } = setup();
    const { back, flying } = hide(balls);
    balls.update(FRAME_MS, back, []);
    expect(bursts).not.toHaveBeenCalled();
    expect(puff).not.toHaveBeenCalled();
    expect(shown(balls)).toBe(flying);
    for (let now = back; now < back + 3_000; now += FRAME_MS) balls.update(FRAME_MS, now, []);
    expect([bursts.mock.calls.length, shown(balls)]).toEqual([flying, 0]);
  });

  test('가리기 직전에 던진 내 공도 조용히 빠지고, 돌아와 던진 것은 바로 날아 짝지어진다', () => {
    const { balls, bursts } = setup();
    const { at, path } = throwers[0]!;
    balls.throwMine(at, path, 0);
    balls.update(FRAME_MS, 100, []);
    const { back, flying } = hide(balls, 100);
    balls.update(FRAME_MS, back, []);
    balls.throwMine(at, path, back);
    balls.thrown({ id: 9_999, from: 'me', ...path }, true, back + 50);
    balls.update(FRAME_MS, back + 50, []);
    expect(shown(balls)).toBe(flying + 1);
    expect(bursts).not.toHaveBeenCalled();
    balls.hit({ id: 9_999, x: 1, y: 1, z: 1, target: 'other', froze: false });
    expect([bursts.mock.calls.length, shown(balls)]).toEqual([1, flying + 1]);
  });
});

test('같은 자리를 돌려쓴 눈덩이도 앞서 날던 것의 상태를 물려받지 않는다', () => {
  const { balls, bursts } = setup();
  const [a, b] = longThrows(2) as [
    ReturnType<typeof longThrows>[0],
    ReturnType<typeof longThrows>[0],
  ];
  let now = 0;
  for (let id = 1; id <= 300; id++, now += 3_000) {
    const { path, sec } = id % 2 ? a! : b!;
    balls.thrown({ id, from: 'other', ...path }, false, now);
    balls.update(FRAME_MS, now + 100, []);
    expect(shown(balls)).toBe(1);
    balls.update(FRAME_MS, now + sec * 1000 + 1, []);
    expect([shown(balls), bursts.mock.calls.length]).toEqual([0, id]);
  }
});
