import { MAPS } from '@psv/shared';
import { beforeEach, expect, test } from 'vitest';
import { getDb, type Db } from './database';
import { claimHouse, housesOf, moveHouses, villageHouses } from './houses';

let db: Db;
beforeEach(() => {
  db = getDb(':memory:');
});

const HOUSES = MAPS.parkseung.houses.length;

test('빈집에 한 자리: 같은 집은 한 명만, 다시 눌러도 성공, 다른 빈집으로 옮기면 원래 집이 빈다', () => {
  expect(claimHouse(db, 'A', 'p1', 3, 1)).toBe(true);
  expect(claimHouse(db, 'A', 'p2', 3, 2)).toBe(false);
  expect(claimHouse(db, 'A', 'p1', 3, 3)).toBe(true);
  expect(claimHouse(db, 'A', 'p1', 5, 4)).toBe(true);
  expect(villageHouses(db, 'A')).toEqual([{ playerId: 'p1', house: 5 }]);
  expect(claimHouse(db, 'A', 'p2', 3, 5)).toBe(true);
  // 못 옮기면 원래 자리 그대로
  expect(claimHouse(db, 'A', 'p1', 3, 6)).toBe(false);
  expect(claimHouse(db, 'B', 'p1', 3, 7)).toBe(true);
  expect(housesOf(db, 'p1')).toEqual(
    new Map([
      ['A', 5],
      ['B', 3],
    ]),
  );
});

test('다 차면 자리가 없는 사람만 문패가 가장 적은 집에서 같이 산다', () => {
  for (let i = 0; i < HOUSES; i++) claimHouse(db, 'A', `p${i}`, i, i);
  expect(claimHouse(db, 'A', 'p0', 1, 20)).toBe(false);
  expect(claimHouse(db, 'A', 'x', 0, 20)).toBe(true);
  expect(claimHouse(db, 'A', 'y', 0, 21)).toBe(false);
  expect(claimHouse(db, 'A', 'y', 1, 22)).toBe(true);
  expect(villageHouses(db, 'A')).toHaveLength(HOUSES + 2);
});

test('맵에 없는 집 번호는 자리가 없는 것과 같고, 다시 고르면 덮어쓴다', () => {
  db.prepare('INSERT INTO village_houses VALUES (?, ?, ?, ?)').run('A', 99, 'p1', 1);
  expect(villageHouses(db, 'A')).toEqual([]);
  expect(housesOf(db, 'p1').size).toBe(0);
  expect(claimHouse(db, 'A', 'p1', 2, 2)).toBe(true);
  expect(villageHouses(db, 'A')).toEqual([{ playerId: 'p1', house: 2 }]);
});

test('옮기기: 받는 쪽에 자리가 있는 마을은 그대로 두고 나머지만 따라온다', () => {
  claimHouse(db, 'A', 'old', 1, 1);
  claimHouse(db, 'B', 'old', 2, 1);
  claimHouse(db, 'B', 'new', 3, 2);
  moveHouses(db, 'old', 'new');
  expect(housesOf(db, 'old').size).toBe(0);
  expect(housesOf(db, 'new')).toEqual(
    new Map([
      ['A', 1],
      ['B', 3],
    ]),
  );
});
