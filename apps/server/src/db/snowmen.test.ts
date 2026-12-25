import { afterEach, beforeEach, expect, test } from 'vitest';
import { getDb, type Db } from './database';
import {
  mergeMakers,
  moveSnowmen,
  saveVillageSnowmen,
  villageSnowmen,
  type SavedSnowman,
} from './snowmen';

let db: Db;
beforeEach(() => (db = getDb(':memory:')));
afterEach(() => db.close());

const snowman = (id: string, makers: [string, string][]): SavedSnowman => ({
  ...{ id, x: 1, z: 2, ry: 0, balls: [0.5, 0.4] },
  ...{ face: 'cat', hat: '', scarf: 'red', arms: '' },
  makers: makers.map(([playerId, nickname]) => ({ playerId, nickname })),
});

test('마을마다 순서대로 남고, 다시 저장하면 바뀐다', () => {
  const two = [snowman('a', [['p1', '하나']]), snowman('b', [['p2', '둘']])];
  saveVillageSnowmen(db, 'AAAAAA', two);
  saveVillageSnowmen(db, 'BBBBBB', []);
  expect(villageSnowmen(db, 'AAAAAA')).toEqual(two);
  expect(villageSnowmen(db, 'BBBBBB')).toEqual([]);
  expect(villageSnowmen(db, 'CCCCCC')).toEqual([]);
  saveVillageSnowmen(db, 'AAAAAA', two.slice(1));
  expect(villageSnowmen(db, 'AAAAAA')).toEqual(two.slice(1));
});

test('없어진 꾸미기나 틀린 크기의 눈사람만 버린다', () => {
  const good = snowman('good', [['p', '가']]);
  const rows = [
    good,
    { ...good, hat: '없는모자' },
    { ...good, balls: [99] },
    { ...good, balls: [] },
  ];
  saveVillageSnowmen(db, 'AAAAAA', rows);
  expect(villageSnowmen(db, 'AAAAAA')).toEqual([good]);
});

test('사람이 합쳐지면 만든 사람도 옮기고, 둘이 함께 만든 것은 하나로 합친다', () => {
  saveVillageSnowmen(db, 'AAAAAA', [
    snowman('a', [
      ['old', '옛'],
      ['new', '새'],
    ]),
    snowman('b', [['older', '남']]),
  ]);
  saveVillageSnowmen(db, 'BBBBBB', [snowman('c', [['old', '옛']])]);
  moveSnowmen(db, 'old', 'new');
  const makers = (code: string) =>
    villageSnowmen(db, code).map((s) => s.makers.map((m) => m.playerId));
  expect(makers('AAAAAA')).toEqual([['new'], ['older']]);
  expect(makers('BBBBBB')).toEqual([['new']]);
});

test('세운 사람과 쌓은 사람이 합쳐져도 처음 세운 자리는 그대로다', () => {
  const { makers } = snowman('s', [
    ['founder', '하나'],
    ['friend', '두리'],
    ['stacker', '세찌'],
  ]);
  const ids = (from: string, to: string) => mergeMakers(makers, from, to).map((m) => m.playerId);
  expect(ids('founder', 'stacker')).toEqual(['stacker', 'friend']);
  expect(ids('stacker', 'founder')).toEqual(['founder', 'friend']);
});
