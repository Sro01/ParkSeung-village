import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { defineServer, matchMaker, type AuthContext } from '@colyseus/core';
import type { Room as ClientRoom } from '@colyseus/sdk';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import {
  createProgress,
  DEFAULT_OUTFIT,
  MAPS,
  ROOM_CLOSE_EVENT_ENDED,
  VILLAGE_ROOM,
  type JoinOptions,
  type MapId,
  type PlayerProgress,
} from '@psv/shared';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { getDb, type Db } from '../db/database';
import { villageHouses } from '../db/houses';
import { getPlayerProgress, issueTransferCode, putPlayerProgress } from '../db/players';
import { villageSnowmen } from '../db/snowmen';
import { createVillage, getVillage } from '../db/villages';
import { homeIdOf } from '../homeId';
import { createApp } from '../http/routes';
import { EVENT_CLOSE_MS } from './eventClock';
import type { RoomState } from './state';
import {
  defineVillageRoom,
  notifyPlayerMerged,
  notifyVillagePlay,
  syncResident,
  type VillageRoom,
} from './VillageRoom';

const FAR_FUTURE = Date.UTC(2100, 0, 1);
let db: Db;
let colyseus: ColyseusTestServer;
let http: Server;
let api: string;
const event = { endsAt: FAR_FUTURE };

// index.ts처럼 REST와 방을 같은 DB와 알림으로 잇는다
beforeAll(async () => {
  db = getDb(':memory:');
  colyseus = await boot(
    defineServer({
      rooms: { [VILLAGE_ROOM]: defineVillageRoom(db, undefined, event) },
      greet: false,
      gracefullyShutdown: false,
    }),
  );
  http = createServer(
    createApp({
      db,
      onVillagePlay: notifyVillagePlay,
      onResidentChange: (playerId) => syncResident(db, playerId),
      onPlayerMerged: notifyPlayerMerged,
    }),
  );
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  api = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});
afterEach(async () => {
  event.endsAt = FAR_FUTURE;
  await colyseus.cleanup();
});
afterAll(async () => {
  await new Promise((resolve) => http.close(resolve));
  await colyseus.shutdown();
  db.close();
});

type Client = ClientRoom<VillageRoom, RoomState>;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const newVillage = () => createVillage(db, 'founder', Date.now(), Math.random);

let seq = 0;
const options = (patch: Partial<JoinOptions> = {}): JoinOptions => ({
  kind: 'public',
  map: 'xmas',
  playerId: `xmas-secret-${++seq}`,
  nickname: '주민',
  gender: 'female',
  outfit: { ...DEFAULT_OUTFIT },
  level: 1,
  ...patch,
});

async function enter(client: Client) {
  const ended = vi.fn();
  const closed = vi.fn();
  client.onMessage('*', (type: string | number) => {
    if (type === 'eventEnded') ended();
  });
  client.onLeave(closed);
  client.reconnection.enabled = false;
  await client.waitForInitialState();
  const room = colyseus.getRoomById(client.roomId) as unknown as VillageRoom;
  return { client, room, me: room.state.players.get(client.sessionId)!, ended, closed };
}
const join = async (patch: Partial<JoinOptions> = {}) =>
  enter((await colyseus.sdk.joinOrCreate(VILLAGE_ROOM, options(patch))) as Client);

const joinError = (patch: Partial<JoinOptions>) =>
  colyseus.sdk.joinOrCreate(VILLAGE_ROOM, options(patch)).then(
    () => 'joined',
    (e: Error) => e.message,
  );

async function post(path: string, body: unknown): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`${api}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

/** 이벤트를 지금 끝내고 방의 알림이 닿을 때까지 기다린다. 뒤로 ms만큼 시계를 보내는 함수를 돌려준다 */
async function endEvent({
  room,
  ended,
}: Awaited<ReturnType<typeof enter>>): Promise<(ms: number) => void> {
  // 입장 검사는 실제 시각, 열린 방은 room.now를 본다
  event.endsAt = Date.now() - 1;
  let now = FAR_FUTURE;
  room.now = () => now;
  await vi.waitFor(() => expect(ended).toHaveBeenCalledTimes(1), 2000);
  return (ms) => {
    now += ms;
  };
}

describe('포털로 넘어온 자리', () => {
  type At = { x: number; z: number; ry: number };
  const nearSpawn = (map: MapId, me: At) => {
    const { spawn } = MAPS[map];
    expect(Math.hypot(me.x - spawn.x, me.z - spawn.z)).toBeLessThanOrEqual(2);
  };
  const atPortal = (map: MapId, from: MapId, me: At) => {
    const { at, rotY } = MAPS[map].portals.find((p) => p.to === from)!;
    expect(Math.hypot(me.x - at.x, me.z - at.z)).toBeLessThan(2);
    // -π와 π는 같은 방향이다
    expect(Math.cos(me.ry - rotY)).toBeCloseTo(1, 5);
  };

  test.each([
    ['xmas', 'parkseung'],
    ['parkseung', 'xmas'],
    ['dong101', 'parkseung'],
    ['parkseung', 'dong101'],
  ] as const)('%s에 %s에서 오면 그리로 돌아가는 포털 앞이다', async (map, fromMap) => {
    atPortal(map, fromMap, (await join({ map, fromMap })).me);
  });

  test('친구 마을 안에서도 같고, 값이 없거나 짝 포털이 없으면 보통 시작 지점이다', async () => {
    const at = { kind: 'friend', code: newVillage() } as const;
    atPortal('xmas', 'parkseung', (await join({ ...at, fromMap: 'parkseung' })).me);
    nearSpawn('xmas', (await join(at)).me);
    nearSpawn('xmas', (await join({ ...at, fromMap: 'dong101' })).me);
    nearSpawn('parkseung', (await join({ ...at, map: 'parkseung', fromMap: 'myroom' })).me);
  });

  test('이벤트가 끝나 포털이 사라졌으면 보통 시작 지점이다', async () => {
    event.endsAt = Date.now() - 1;
    nearSpawn('parkseung', (await join({ map: 'parkseung', fromMap: 'xmas' })).me);
  });
});

describe('이벤트가 끝나는 순간', () => {
  test('자리를 예약해 두고 늦게 온 사람은 EVENT_ENDED로 거절되고, 있던 방의 자리를 잃지 않는다', async () => {
    const a = await join();
    const home = await join({ map: 'parkseung', playerId: 'late' });
    const context = { headers: new Headers() } as AuthContext;
    const seat = await matchMaker.joinOrCreate(
      VILLAGE_ROOM,
      options({ playerId: 'late' }),
      context,
    );
    expect(seat.roomId).toBe(a.client.roomId);
    await endEvent(a);
    await expect(colyseus.sdk.consumeSeatReservation(seat)).rejects.toThrow('EVENT_ENDED');
    expect(a.room.state.players.size).toBe(1);
    expect(home.room.state.players.has(home.client.sessionId)).toBe(true);
    expect(home.closed).not.toHaveBeenCalled();
  });

  test('끊겨 있던 사람과 끝난 뒤 끊긴 사람은 다시 붙지 못하지만 박승마을에는 들어간다', async () => {
    const stay = await join();
    const early = await join({ playerId: 'early' });
    const later = await join({ playerId: 'later' });
    const tokens = [early, later].map((j) => j.client.reconnectionToken);
    await early.client.leave(false);
    await vi.waitFor(() => expect(stay.room.reconnecting).toBe(1));
    await endEvent(stay);
    await vi.waitFor(() => expect(later.ended).toHaveBeenCalledTimes(1));
    await later.client.leave(false);
    await vi.waitFor(() => expect(stay.room.members.size).toBe(1));
    expect(stay.room.reconnecting).toBe(0);
    for (const token of tokens) await expect(colyseus.sdk.reconnect(token)).rejects.toThrow();
    expect(stay.room.state.players.size).toBe(1);
    for (const playerId of ['early', 'later'])
      expect(await joinError({ map: 'parkseung', playerId })).toBe('joined');
  });

  test('알림을 받고 같은 마을로 돌아간 사람은 이벤트 방이 닫혀도 끊기지 않고, 남은 사람만 닫힌다', async () => {
    const code = newVillage();
    const who = { kind: 'friend', code, playerId: 'mover' } as const;
    const a = await join(who);
    const idle = await join({ kind: 'friend', code });
    const skip = await endEvent(a);
    // 돌아가는 입장이 옛 방의 퇴장보다 먼저 닿아도 된다
    const back = await join({ ...who, map: 'parkseung' });
    // 박승마을의 포털로 다시 가려 해도 막히고 지금 자리는 그대로다
    expect(await joinError(who)).toBe('EVENT_ENDED');
    skip(EVENT_CLOSE_MS);
    await vi.waitFor(() => expect(idle.closed).toHaveBeenCalled(), 2000);
    expect(idle.closed.mock.calls[0]?.[0]).toBe(ROOM_CLOSE_EVENT_ENDED);
    await sleep(1200);
    expect(colyseus.getRoomById(a.client.roomId)).toBeUndefined();
    expect(back.closed).not.toHaveBeenCalled();
    expect([...back.room.state.players.keys()]).toEqual([back.client.sessionId]);
  });
});

test('박승마을 방과 크리스마스 방에서 동시에 저장해도 장식·집·눈사람·씅코인·친밀도가 서로 덮이지 않는다', async () => {
  const code = newVillage();
  const mine = { kind: 'friend', code } as const;
  const save = (p: PlayerProgress) => post('/api/players', { playerId: p.playerId, progress: p });
  const start = { ...createProgress('host', '주인', 'female', 1000), coin: 10, affinityPoints: 5 };
  putPlayerProgress(db, start);
  const host = await join({ ...mine, map: 'parkseung', playerId: 'host', nickname: '주인' });
  const guest = await join({ ...mine, playerId: 'guest', nickname: '손님' });
  expect(guest.client.roomId).not.toBe(host.client.roomId);

  // 크리스마스 방: 눈사람을 놓고 아직 저장하지 않은 채
  const yard = { x: 10.5, z: 11.5 };
  expect(MAPS.xmas.blocked[11]?.[10]).toBe('.');
  Object.assign(guest.me, { ...yard, roll: 0.5 });
  guest.client.send('dropSnow');
  await guest.room.waitForMessage('dropSnow');
  expect(villageSnowmen(db, code)).toEqual([]);

  // 박승마을 방과 REST: 집, 마을 한 판, 씅코인·친밀도 백업
  const { door } = MAPS.parkseung.houses[2]!;
  Object.assign(host.me, { x: door.x, z: door.z });
  host.client.send('claimHouse', { house: 2 });
  await host.room.waitForMessage('claimHouse');
  const played = await post('/api/scores', {
    ...{ playerId: 'host', nickname: '주인', game: 'patChallenge', score: 50 },
    ...{ durationMs: 10_000, villageCode: code },
  });
  expect(played.body).toMatchObject({ accepted: true, village: { plays: 1 } });
  const richer = { ...start, coin: 77, affinityPoints: 42, updatedAt: 2000 };
  expect((await save(richer)).status).toBe(200);

  await guest.room.disconnect();
  await host.room.disconnect();
  expect(getVillage(db, code)?.plays).toBe(1);
  expect(villageHouses(db, code)).toEqual([{ playerId: 'host', house: 2 }]);
  expect(getPlayerProgress(db, 'host')).toMatchObject({ coin: 77, affinityPoints: 42 });
  expect(villageSnowmen(db, code)).toMatchObject([{ makers: [{ playerId: 'guest' }] }]);

  // 다시 열어도 두 방 모두 제 것을 되살린다
  const again = await join({ ...mine, map: 'parkseung' });
  const snow = await join(mine);
  expect(again.room.state.residents.get(homeIdOf('host'))?.house).toBe(2);
  expect([again.room, snow.room].map((r) => r.state.decorations.length)).toEqual([1, 1]);
  expect([again.room, snow.room].map((r) => r.state.snowmen.size)).toEqual([0, 1]);
});

test('저장을 기다리는 눈사람이 있을 때 이전 코드로 합쳐져도 새 사람의 것으로 남는다', async () => {
  const code = newVillage();
  const local = createProgress('phone', '폰집', 'female', 1000);
  putPlayerProgress(db, local);
  putPlayerProgress(db, createProgress('tablet', '태블릿', 'female', 1000));
  const a = await join({ kind: 'friend', code, playerId: 'phone', nickname: '폰집' });
  Object.assign(a.me, { x: 10.5, z: 11.5, roll: 0.5 });
  a.client.send('dropSnow');
  await a.room.waitForMessage('dropSnow');
  const res = await post('/api/transfer', {
    code: issueTransferCode(db, 'tablet', Math.random),
    localProgress: local,
  });
  expect(res.body).toMatchObject({ progress: { playerId: 'tablet' } });
  const b = await join({ kind: 'friend', code, playerId: 'tablet', nickname: '태블릿' });
  const [snowman] = [...b.room.state.snowmen.values()];
  expect([...snowman!.owners]).toEqual([b.client.sessionId]);
  await b.room.disconnect();
  expect(villageSnowmen(db, code)[0]?.makers.map((m) => m.playerId)).toEqual(['tablet']);
});

describe('손에 든 간식', () => {
  const { fire } = MAPS.xmas.treats!;
  async function holding(patch: Partial<JoinOptions>) {
    const j = await join(patch);
    Object.assign(j.me, { x: fire.x + 2, z: fire.z });
    j.client.send('takeTreat', { kind: 'marshmallow' });
    await j.room.waitForMessage('takeTreat');
    expect(j.me.treat).toBe('marshmallow');
    expect(j.room.treats.ticking).toBe(true);
    return j;
  }
  const hand = (room: VillageRoom, id: string) => {
    const p = room.state.players.get(id)!;
    return [p.treat, p.treatLevel];
  };

  test('끊겼다 같은 자리로 돌아오면 빈손이다', async () => {
    const watcher = await join();
    const a = await holding({});
    const token = a.client.reconnectionToken;
    await a.client.leave(false);
    await vi.waitFor(() => expect(a.room.reconnecting).toBe(1));
    const back = (await colyseus.sdk.reconnect(token)) as Client;
    expect(back.sessionId).toBe(a.client.sessionId);
    expect(hand(a.room, back.sessionId)).toEqual(['', 0]);
    await vi.waitFor(() =>
      expect(watcher.client.state.players.get(back.sessionId)?.treat).toBe(''),
    );
    expect(a.room.treats.ticking).toBe(false);
  });

  test('박승마을에 갔다 와도, 다른 기기로 다시 들어와도 빈손이고 굽는 타이머가 남지 않는다', async () => {
    const who = { kind: 'friend', code: newVillage(), playerId: 'cook' } as const;
    await join({ kind: 'friend', code: who.code });
    const a = await holding(who);
    // 옛 방에서 나가기 전에 새 방에 먼저 붙는 순서
    const village = await join({ ...who, map: 'parkseung' });
    expect(hand(village.room, village.client.sessionId)).toEqual(['', 0]);
    expect(a.room.treats.ticking).toBe(false);

    const again = await holding(who);
    expect(again.client.roomId).toBe(a.client.roomId);
    const other = await join(who);
    expect(hand(other.room, other.client.sessionId)).toEqual(['', 0]);
    expect(other.room.state.players.size).toBe(2);
    expect(other.room.treats.ticking).toBe(false);
  });
});
