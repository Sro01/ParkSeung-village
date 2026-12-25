import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { defineServer } from '@colyseus/core';
import type { Room as ClientRoom } from '@colyseus/sdk';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import {
  createProgress,
  DEFAULT_OUTFIT,
  HOUSE_RADIUS,
  MAPS,
  VILLAGE_ROOM,
  type HouseResident,
  type JoinOptions,
  type ServerMessages,
} from '@psv/shared';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { getDb, type Db } from '../db/database';
import { claimHouse, villageHouses } from '../db/houses';
import { putPlayerProgress } from '../db/players';
import { addVillageMember, createVillage, saveVillageProgress } from '../db/villages';
import { homeIdOf } from '../homeId';
import { createApp } from '../http/routes';
import type { RoomState } from './state';
import { defineVillageRoom, syncResident, type VillageRoom } from './VillageRoom';

let db: Db;
let colyseus: ColyseusTestServer;
let http: Server;
let api: string;

beforeAll(async () => {
  db = getDb(':memory:');
  colyseus = await boot(
    defineServer({
      rooms: { [VILLAGE_ROOM]: defineVillageRoom(db) },
      greet: false,
      gracefullyShutdown: false,
    }),
  );
  http = createServer(
    createApp({ db, onResidentChange: (playerId) => syncResident(db, playerId) }),
  );
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  api = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});
afterEach(async () => {
  await colyseus.cleanup();
});
afterAll(async () => {
  await new Promise((resolve) => http.close(resolve));
  await colyseus.shutdown();
  db.close();
});

type Client = ClientRoom<VillageRoom, RoomState>;
type ClaimResult = ServerMessages['claimResult'];
interface Joined {
  client: Client;
  answers: ClaimResult[];
  reveals: unknown[];
}

const { houses, spawn } = MAPS.parkseung;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const newVillage = () => createVillage(db, 'founder', Date.now(), Math.random);

let seq = 0;
function options(patch: Partial<JoinOptions>): JoinOptions {
  seq += 1;
  return {
    kind: 'friend',
    map: 'parkseung',
    playerId: `house-secret-${seq}`,
    nickname: '주민',
    gender: 'female',
    outfit: { ...DEFAULT_OUTFIT },
    level: 1,
    ...patch,
  };
}

async function join(patch: Partial<JoinOptions>): Promise<Joined> {
  const client = (await colyseus.sdk.joinOrCreate(VILLAGE_ROOM, options(patch))) as Client;
  const joined: Joined = { client, answers: [], reveals: [] };
  client.onMessage('*', (type: string | number, message: unknown) => {
    if (type === 'claimResult') joined.answers.push(message as ClaimResult);
    if (type === 'reveal') joined.reveals.push(message);
  });
  await client.waitForInitialState();
  return joined;
}

async function joinError(patch: Partial<JoinOptions>): Promise<string> {
  try {
    await colyseus.sdk.joinOrCreate(VILLAGE_ROOM, options(patch));
  } catch (e) {
    return (e as Error).message;
  }
  return 'joined';
}

const roomOf = (j: Joined) => colyseus.getRoomById(j.client.roomId) as unknown as VillageRoom;
const playerOf = (j: Joined) => roomOf(j).state.players.get(j.client.sessionId)!;

/** 문 앞에서 off(m)만큼 옆에 세우고 신청한다 */
function press(j: Joined, house: number, off = 0): void {
  const { door } = houses[house]!;
  Object.assign(playerOf(j), { x: door.x + off, z: door.z });
  j.client.send('claimHouse', { house });
}

async function claim(j: Joined, house: number, off = 0): Promise<ClaimResult> {
  const n = j.answers.length;
  press(j, house, off);
  await vi.waitFor(() => expect(j.answers.length).toBe(n + 1));
  return j.answers[n]!;
}

/** 이 클라이언트에 보이는 문패(집 번호 순) */
const plates = (j: Joined): HouseResident[] =>
  [...j.client.state.residents.values()]
    .map(({ homeId, house, nickname, visitors }) => ({ homeId, house, nickname, visitors }))
    .sort((a, b) => a.house - b.house);

const seesPlates = (j: Joined, want: Partial<HouseResident>[]) =>
  vi.waitFor(() => {
    expect(plates(j)).toHaveLength(want.length);
    expect(plates(j)).toMatchObject(want);
  });

const post = async (path: string, body: unknown) => {
  const res = await fetch(`${api}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as Record<string, unknown>;
};

const saved = (playerId: string, nickname: string, updatedAt = 1000) => ({
  ...createProgress(playerId, nickname, 'female', 1000),
  updatedAt,
});

describe('집 자리 신청', () => {
  test('동시에 신청하면 한 명만 되고, 다시 눌러도 성공이며 행은 하나, 문패는 모두에게 보인다', async () => {
    const code = newVillage();
    const a = await join({ code, playerId: 'race-a', nickname: '가영' });
    const b = await join({ code, playerId: 'race-b', nickname: '나영' });
    expect(playerOf(a).homeId).toBe(homeIdOf('race-a'));
    press(a, 3);
    press(b, 3);
    await vi.waitFor(() => expect([a.answers.length, b.answers.length]).toEqual([1, 1]));
    const [won, lost] = a.answers[0]!.ok ? [a, b] : [b, a];
    expect(won.answers).toEqual([{ house: 3, ok: true }]);
    expect(lost.answers).toEqual([{ house: 3, ok: false, reason: 'TAKEN' }]);
    // 답이 왔을 때 문패는 이미 보인다
    expect(plates(won)).toEqual([
      {
        homeId: playerOf(won).homeId,
        house: 3,
        nickname: playerOf(won).nickname,
        visitors: 0,
      },
    ]);
    expect(plates(lost)).toEqual(plates(won));

    expect(await claim(won, 3)).toEqual({ house: 3, ok: true });
    expect(villageHouses(db, code)).toHaveLength(1);
    expect(await claim(lost, 4)).toEqual({ house: 4, ok: true });
    await seesPlates(won, [{ house: 3 }, { house: 4 }]);
    for (const j of [a, b])
      expect(JSON.stringify([j.client.state.toJSON(), j.answers])).not.toContain('race-');
  });

  test('이사하면 원래 집이 비고 문패가 옮겨 간다. 이웃집으로는 못 가고 원래 자리는 그대로다', async () => {
    const code = newVillage();
    const a = await join({ code, playerId: 'move-a', nickname: '가영' });
    const b = await join({ code, playerId: 'move-b', nickname: '나영' });
    await claim(a, 3);
    expect(await claim(a, 5)).toEqual({ house: 5, ok: true });
    await seesPlates(b, [{ house: 5, nickname: '가영' }]);
    expect(await claim(b, 3)).toEqual({ house: 3, ok: true });
    expect(await claim(a, 3)).toEqual({ house: 3, ok: false, reason: 'TAKEN' });
    await seesPlates(b, [
      { house: 3, nickname: '나영' },
      { house: 5, nickname: '가영' },
    ]);
    expect(villageHouses(db, code)).toHaveLength(2);
  });

  test('12채가 다 차면 문패가 가장 적은 집에서만 같이 산다', async () => {
    const code = newVillage();
    houses.forEach((_, i) => claimHouse(db, code, `full-${i}`, i, i));
    claimHouse(db, code, 'full-extra', 0, 100);
    const a = await join({ code, playerId: 'full-a' });
    expect(await claim(a, 0)).toEqual({ house: 0, ok: false, reason: 'TAKEN' });
    expect(await claim(a, 1)).toEqual({ house: 1, ok: true });
    // 자리가 생긴 뒤에는 다른 집으로 못 간다
    expect(await claim(a, 2)).toEqual({ house: 2, ok: false, reason: 'TAKEN' });
    expect(plates(a).filter((r) => r.house === 1)).toHaveLength(2);
    expect(plates(a)).toHaveLength(14);
  });

  test('끊긴 뒤 다시 들어와 같은 집·다른 빈집을 신청해도 성공하고 행은 하나', async () => {
    const code = newVillage();
    let a = await join({ code, playerId: 'again-a' });
    for (const [first, then] of [
      [2, 2],
      [2, 7],
    ] as const) {
      press(a, first);
      await vi.waitFor(() => expect(villageHouses(db, code)[0]?.house).toBe(first));
      a.client.reconnection.enabled = false;
      await a.client.leave(false);
      a = await join({ code, playerId: 'again-a' });
      expect(await claim(a, then)).toEqual({ house: then, ok: true });
      expect(villageHouses(db, code)).toEqual([{ playerId: 'again-a', house: then }]);
    }
  });

  test('멀리서·공개 채널·101동·마이룸·없는 번호·주민 자격이 없어진 연결은 거절', async () => {
    const code = newVillage();
    saveVillageProgress(db, code, { plays: 10, revealedAt: 1 });
    const no = { house: 6, ok: false, reason: 'REJECTED' };
    const a = await join({ code, playerId: 'reject-a' });
    // 마지막 이동이 늦게 닿는 만큼은 봐준다
    expect(await claim(a, 6, HOUSE_RADIUS + 1)).toEqual(no);
    a.client.send('claimHouse', { house: houses.length });
    a.client.send('claimHouse', { house: -1 });
    await sleep(150);
    expect(a.answers).toHaveLength(1);
    db.prepare('DELETE FROM village_members WHERE player_id = ?').run('reject-a');
    expect(await claim(a, 6)).toEqual(no);
    expect(await claim(await join({ kind: 'public' }), 6)).toEqual(no);
    expect(await claim(await join({ code, map: 'dong101' }), 6)).toEqual(no);
    expect(villageHouses(db, code)).toEqual([]);

    claimHouse(db, code, 'reject-b', 0, 1);
    expect(await claim(await join({ code, map: 'myroom', playerId: 'reject-b' }), 6)).toEqual(no);
    expect(villageHouses(db, code)).toEqual([{ playerId: 'reject-b', house: 0 }]);
    const c = await join({ code });
    expect(await claim(c, 6, HOUSE_RADIUS + 0.3)).toEqual({ house: 6, ok: true });
  });

  test('너무 자주 눌러도, 저장하다 오류가 나도 거절로 답한다', async () => {
    const code = newVillage();
    const a = await join({ code });
    const now = Date.now();
    roomOf(a).now = () => now;
    for (let i = 0; i < 3; i++) expect((await claim(a, 1)).ok).toBe(true);
    expect(await claim(a, 2)).toEqual({ house: 2, ok: false, reason: 'REJECTED' });

    const b = await join({ code });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    db.exec('ALTER TABLE village_houses RENAME TO away');
    try {
      expect(await claim(b, 4)).toEqual({ house: 4, ok: false, reason: 'REJECTED' });
      expect(log).toHaveBeenCalledOnce();
    } finally {
      db.exec('ALTER TABLE away RENAME TO village_houses');
      log.mockRestore();
    }
    expect(await claim(b, 4)).toEqual({ house: 4, ok: true });
  });
});

describe('문패', () => {
  test('마이룸에 드나들고 끊기는 대로 자리를 가진 모든 마을의 문패 인원이 바뀐다', async () => {
    const [codeA, codeB] = [newVillage(), newVillage()];
    claimHouse(db, codeA, 'plate-owner', 2, 1);
    claimHouse(db, codeB, 'plate-owner', 9, 1);
    putPlayerProgress(db, saved('plate-owner', '집주인'));
    const inA = await join({ code: codeA });
    const inB = await join({ code: codeB });
    const visitors = async (n: number) => {
      await seesPlates(inA, [{ house: 2, nickname: '집주인', visitors: n }]);
      await seesPlates(inB, [{ house: 9, nickname: '집주인', visitors: n }]);
    };
    await visitors(0);
    const home = homeIdOf('plate-owner');
    const guest = await join({ code: codeA, map: 'myroom', home });
    await visitors(1);
    const owner = await join({ code: codeB, map: 'myroom', playerId: 'plate-owner' });
    expect(owner.client.state.homeId).toBe(home);
    expect(owner.client.state.players.get(owner.client.sessionId)?.homeId).toBe(home);
    await visitors(2);
    guest.client.reconnection.enabled = false;
    const token = guest.client.reconnectionToken;
    await guest.client.leave(false);
    await visitors(1);
    const back = await colyseus.sdk.reconnect(token);
    await visitors(2);
    await back.leave();
    await visitors(1);
    // 집에서 나와 마을로 돌아온 주인
    await join({ code: codeA, playerId: 'plate-owner', fromHome: home });
    await visitors(0);
  });

  test('닉네임: 백업 전에는 방에 있는 사람의 것, 저장하면 바로 바뀐다', async () => {
    const code = newVillage();
    claimHouse(db, code, 'name-a', 1, 1);
    const b = await join({ code });
    await seesPlates(b, [{ nickname: '이웃' }]);
    await join({ code, playerId: 'name-a', nickname: '가영' });
    await seesPlates(b, [{ nickname: '가영' }]);
    await post('/api/players', { playerId: 'name-a', progress: saved('name-a', '새이름') });
    await seesPlates(b, [{ nickname: '새이름' }]);
  });

  test('방이 새로 열려도 표에서 되살아나고, 범위 밖 번호가 있어도 열린다. 공개 채널에는 없다', async () => {
    const code = newVillage();
    db.prepare('INSERT INTO village_houses VALUES (?, ?, ?, ?)').run(code, 200, 'restore-x', 1);
    const a = await join({ code, playerId: 'restore-a', nickname: '가영' });
    await claim(a, 8);
    const { roomId } = a.client;
    await a.client.leave();
    await vi.waitFor(() => expect(colyseus.getRoomById(roomId)).toBeUndefined());
    const again = await join({ code, playerId: 'restore-a', nickname: '가영' });
    expect(again.client.roomId).not.toBe(roomId);
    expect(plates(again)).toMatchObject([{ house: 8, nickname: '가영', visitors: 0 }]);
    const pub = await join({ kind: 'public', playerId: 'restore-b' });
    expect(plates(pub)).toEqual([]);
    expect(playerOf(pub).homeId).toBe('');
  });

  test('이전 코드로 합치면 문패도 옮겨 가고, 둘 다 자리가 있던 마을에는 받는 쪽만 남는다', async () => {
    const [codeA, codeB] = [newVillage(), newVillage()];
    for (const id of ['merge-old', 'merge-new']) addVillageMember(db, codeB, id, 1);
    claimHouse(db, codeA, 'merge-old', 1, 1);
    claimHouse(db, codeB, 'merge-old', 2, 1);
    claimHouse(db, codeB, 'merge-new', 3, 1);
    await post('/api/players', { playerId: 'merge-old', progress: saved('merge-old', '옛사람') });
    await post('/api/players', {
      playerId: 'merge-new',
      progress: saved('merge-new', '새사람', 9000),
    });
    const inA = await join({ code: codeA });
    const inB = await join({ code: codeB });
    await seesPlates(inA, [{ homeId: homeIdOf('merge-old'), house: 1 }]);
    const { code } = await post('/api/players/merge-new/transfer-code', {});
    const res = await post('/api/transfer', {
      code,
      localProgress: saved('merge-old', '옛사람'),
    });
    const { nickname } = res.progress as { nickname: string };
    const homeId = homeIdOf('merge-new');
    await seesPlates(inA, [{ homeId, house: 1, nickname }]);
    await seesPlates(inB, [{ homeId, house: 3, nickname }]);
  });
});

describe('드나들기', () => {
  test('그 마을에 자리가 있는 집만 들어가고, 101동이 닫힌 마을에서도 열린다', async () => {
    const [code, other] = [newVillage(), newVillage()];
    addVillageMember(db, code, 'door-owner', 1);
    claimHouse(db, other, 'door-owner', 0, 1);
    const at = { code, map: 'myroom' } as const;
    const home = homeIdOf('door-owner');
    expect(await joinError({ ...at, playerId: 'door-owner' })).toBe('NO_HOME');
    expect(await joinError({ ...at, home })).toBe('NO_HOME');

    const street = await join({ code });
    claimHouse(db, code, 'door-owner', 4, 1);
    const owner = await join({ ...at, playerId: 'door-owner' });
    const guest = await join({ ...at, home });
    expect(guest.client.roomId).toBe(owner.client.roomId);
    // 101동은 그대로 닫혀 있고 공개 연출도 켜지지 않는다
    expect(await joinError({ code, map: 'dong101' })).toBe('NOT_REVEALED');
    await sleep(150);
    for (const j of [street, owner, guest]) {
      expect(j.client.state.revealed).toBe(false);
      expect(j.reveals).toEqual([]);
    }
  });

  test('나온 집의 문 앞에서 문을 등지고 시작하고, 자리가 없는 집이면 보통 시작 지점이다', async () => {
    const code = newVillage();
    claimHouse(db, code, 'out-owner', 7, 1);
    const fromHome = homeIdOf('out-owner');
    const street = await join({ code });
    const guest = await join({ code, fromHome });
    expect(guest.client.roomId).toBe(street.client.roomId);
    const { door, rotY } = houses[7]!;
    expect(playerOf(guest)).toMatchObject(door);
    // -π와 π는 같은 방향이다
    expect(Math.cos(playerOf(guest).ry - rotY)).toBeCloseTo(1, 5);

    const nearSpawn = (j: Joined) => {
      const { x, z } = playerOf(j);
      expect(Math.hypot(x - spawn.x, z - spawn.z)).toBeLessThanOrEqual(2);
    };
    nearSpawn(await join({ code, fromHome: homeIdOf('nobody') }));
    nearSpawn(await join({ kind: 'public', fromHome }));
    nearSpawn(await join({ code, fromHome: 'out-owner' }));
  });
});
