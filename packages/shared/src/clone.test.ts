import { describe, expect, test } from 'vitest';
import {
  CLONE_GAME_ID,
  CLONE_MAPS,
  CLONE_MAP_IDS,
  CLONE_TUNING,
  DEFAULT_OUTFIT,
  RANKED_GAMES,
  RANKED_GAME_IDS,
  cloneJoinOptionsSchema,
  cloneMessageSchemas,
  isWalkable,
  joinOptionsSchema,
  scoreRequestSchema,
} from './index';

const input = { seq: 1, x: 0.5, z: -1, run: false, act: null };

describe('input', () => {
  const ok = (m: object) => cloneMessageSchemas.input.safeParse({ ...input, ...m }).success;

  test('방향은 -1~1, 동작은 정해진 넷이나 null만', () => {
    expect(ok({})).toBe(true);
    for (const act of ['punch', 'groom', 'loaf', 'eat']) expect(ok({ act })).toBe(true);
    for (const x of [1.01, -2, Number.NaN, Infinity, '1', null]) expect(ok({ x })).toBe(false);
    for (const act of ['stun', 'reveal', '', undefined]) expect(ok({ act })).toBe(false);
    for (const seq of [-1, 0.5, 2 ** 32, '1']) expect(ok({ seq })).toBe(false);
    expect(ok({ run: 1 })).toBe(false);
  });

  test('자리나 속도를 끼워 보내도 버린다', () => {
    const parsed = cloneMessageSchemas.input.parse({ ...input, px: 3, speed: 9 });
    expect(parsed).toEqual(input);
  });
});

test('맵은 게임 맵만 고르고 null은 무작위', () => {
  const ok = (map: unknown) => cloneMessageSchemas.pickMap.safeParse({ map }).success;
  for (const map of [...CLONE_MAP_IDS, null]) expect(ok(map)).toBe(true);
  for (const map of ['parkseung', '', undefined]) expect(ok(map)).toBe(false);
});

test('입장에는 마을 코드가 꼭 있어야 하고, 마을 옵션의 나머지 칸은 버린다', () => {
  const base = { playerId: 'p1', nickname: '주민', gender: 'male', outfit: DEFAULT_OUTFIT };
  expect(cloneJoinOptionsSchema.safeParse(base).success).toBe(false);
  const parsed = cloneJoinOptionsSchema.parse({ ...base, code: 'ABC234', level: 3, map: 'xmas' });
  expect(parsed).toEqual({ ...base, code: 'ABC234' });
});

test('마을 입장의 fromClone은 틀린 값이 와도 입장을 막지 않는다', () => {
  const base = {
    kind: 'friend',
    map: 'parkseung',
    code: 'ABC234',
    playerId: 'p1',
    nickname: '주민',
    gender: 'male',
    outfit: DEFAULT_OUTFIT,
    level: 1,
  };
  expect(joinOptionsSchema.parse({ ...base, fromClone: true }).fromClone).toBe(true);
  for (const fromClone of ['yes', 1, null, {}])
    expect(joinOptionsSchema.parse({ ...base, fromClone })).toEqual(joinOptionsSchema.parse(base));
});

test('랭킹에는 있지만 점수 접수로는 받지 않는다', () => {
  expect(Object.keys(RANKED_GAMES).sort()).toEqual([...RANKED_GAME_IDS].sort());
  const score = { playerId: 'p1', nickname: '주민', score: 99, durationMs: 1000 };
  expect(scoreRequestSchema.safeParse({ ...score, game: 'flee366' }).success).toBe(true);
  expect(scoreRequestSchema.safeParse({ ...score, game: CLONE_GAME_ID }).success).toBe(false);
});

test('게임 맵은 상태에 실리는 좌표(0~128m) 안이고 그릇 넷에 갈 수 있다', () => {
  for (const id of CLONE_MAP_IDS) {
    const map = CLONE_MAPS[id];
    expect(map.id).toBe(id);
    expect(map.widthCells * map.cellSize).toBeLessThan(128);
    expect(map.depthCells * map.cellSize).toBeLessThan(128);
    for (const bowl of map.bowls) expect(isWalkable(map, bowl)).toBe(true);
  }
});

test('달리는 속도는 먹을수록 줄지만 걷기보다는 빠르다', () => {
  const { runSpeeds, walkSpeed } = CLONE_TUNING.move;
  const speeds = [...runSpeeds, walkSpeed];
  expect(speeds).toEqual([...speeds].sort((a, b) => b - a));
  expect(new Set(speeds).size).toBe(speeds.length);
});
