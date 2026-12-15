import { beforeEach, describe, expect, test } from 'vitest';
import { getDb, type Db } from './database';
import {
  addVillageMember,
  createVillage,
  friendIdsOf,
  getVillage,
  isVillageMember,
  moveVillageMemberships,
  saveVillageProgress,
  villageCodesOf,
} from './villages';

let db: Db;
beforeEach(() => {
  db = getDb(':memory:');
});

describe('마을', () => {
  test('만들면 6자리 코드, 처음 상태, 만든 사람은 구성원', () => {
    const code = createVillage(db, 'p1', 1000, Math.random);
    expect(code).toMatch(/^[23456789A-HJKMNP-Z]{6}$/);
    expect(getVillage(db, code)).toEqual({ code, plays: 0, revealedAt: null, createdAt: 1000 });
    expect(isVillageMember(db, code, 'p1')).toBe(true);
    expect(isVillageMember(db, code, 'p2')).toBe(false);
  });

  test('코드가 겹치면 다시 뽑는다', () => {
    let calls = 0;
    const rand = () => (calls++ < 12 ? 0 : 0.5);
    const a = createVillage(db, 'p1', 1000, rand);
    calls = 0;
    const b = createVillage(db, 'p2', 1000, rand);
    expect(a).toBe('222222');
    expect(b).not.toBe(a);
  });

  test('없는 코드는 null', () => {
    expect(getVillage(db, 'ZZZZZZ')).toBe(null);
  });

  test('발전도 저장', () => {
    const code = createVillage(db, 'p1', 1000, Math.random);
    saveVillageProgress(db, code, { plays: 10, revealedAt: 5000 });
    expect(getVillage(db, code)).toMatchObject({ plays: 10, revealedAt: 5000 });
  });
});

describe('마을 구성원', () => {
  test('중복 추가는 한 번만, 내가 들어간 마을 목록', () => {
    const a = createVillage(db, 'p1', 1000, Math.random);
    const b = createVillage(db, 'p2', 1000, Math.random);
    addVillageMember(db, b, 'p1', 2000);
    addVillageMember(db, b, 'p1', 3000);
    expect(villageCodesOf(db, 'p1').sort()).toEqual([a, b].sort());
    expect(villageCodesOf(db, 'p3')).toEqual([]);
  });

  test('친구 = 마을을 하나라도 공유하는 사람 + 나', () => {
    const a = createVillage(db, 'p1', 1000, Math.random);
    addVillageMember(db, a, 'p2', 1000);
    const b = createVillage(db, 'p3', 1000, Math.random);
    addVillageMember(db, b, 'p2', 1000);
    expect(friendIdsOf(db, 'p1').sort()).toEqual(['p1', 'p2']);
    expect(friendIdsOf(db, 'p2').sort()).toEqual(['p1', 'p2', 'p3']);
    expect(friendIdsOf(db, 'p9')).toEqual(['p9']);
  });

  test('구성원 옮기기: 옛 ID의 마을이 새 ID로 가고 겹쳐도 한 번만', () => {
    const a = createVillage(db, 'old', 1000, Math.random);
    const b = createVillage(db, 'new', 1000, Math.random);
    addVillageMember(db, b, 'old', 1000);
    moveVillageMemberships(db, 'old', 'new');
    expect(villageCodesOf(db, 'old')).toEqual([]);
    expect(villageCodesOf(db, 'new').sort()).toEqual([a, b].sort());
  });
});
