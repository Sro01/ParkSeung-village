import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { defineServer, matchMaker } from '@colyseus/core';
import type { Room as ClientRoom } from '@colyseus/sdk';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import {
  DEFAULT_OUTFIT,
  FRIEND_CAPACITY,
  VILLAGE_DECORATIONS,
  VILLAGE_ROOM,
  type JoinOptions,
} from '@psv/shared';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { getDb, type Db } from '../db/database';
import { addVillageMember, createVillage, getVillage, saveVillageProgress } from '../db/villages';
import { createApp } from '../http/routes';
import type { RoomState } from './state';
import { defineVillageRoom, notifyVillagePlay, type VillageRoom } from './VillageRoom';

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
  http = createServer(createApp({ db, onVillagePlay: notifyVillagePlay }));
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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const decoIds = (n: number) => VILLAGE_DECORATIONS.slice(0, n).map((d) => d.id);

type Client = ClientRoom<VillageRoom, RoomState>;
interface Joined {
  client: Client;
  reveals: unknown[];
}

let seq = 0;
async function join(patch: Partial<JoinOptions> = {}): Promise<Joined> {
  seq += 1;
  const client = (await colyseus.sdk.joinOrCreate(VILLAGE_ROOM, {
    kind: 'friend',
    map: 'parkseung',
    playerId: `reveal-player-${seq}`,
    nickname: '주민',
    gender: 'female',
    outfit: { ...DEFAULT_OUTFIT },
    level: 1,
    ...patch,
  })) as Client;
  const reveals: unknown[] = [];
  client.onMessage('*', (type: string | number, message: unknown) => {
    if (type === 'reveal') reveals.push(message);
  });
  await client.waitForInitialState();
  return { client, reveals };
}

async function joinError(patch: Partial<JoinOptions>): Promise<string> {
  try {
    await join(patch);
  } catch (e) {
    return (e as Error).message;
  }
  return 'joined';
}

const serverRoom = (j: Joined) => colyseus.getRoomById(j.client.roomId) as unknown as VillageRoom;

function village(plays = 0, revealedAt: number | null = null): string {
  const code = createVillage(db, 'owner', Date.now(), Math.random);
  if (plays > 0 || revealedAt !== null) saveVillageProgress(db, code, { plays, revealedAt });
  return code;
}

let scorer = 0;
/** 그 마을 구성원 한 명이 미니게임 한 판을 완료해 점수를 낸다(빈도 제한을 피해 매번 다른 주민) */
async function play(code: string, member = true) {
  scorer += 1;
  const playerId = `scorer-${scorer}`;
  if (member) addVillageMember(db, code, playerId, Date.now());
  const res = await fetch(`${api}/api/scores`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      playerId,
      nickname: '점수주민',
      game: 'patChallenge',
      score: 10,
      durationMs: 10_000,
      villageCode: code,
    }),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as { village?: { plays: number; revealedNow: boolean } };
}

async function waitFor(fn: () => boolean, timeoutMs = 2000) {
  const end = Date.now() + timeoutMs;
  while (!fn()) {
    if (Date.now() > end) throw new Error('조건이 채워지지 않음');
    await sleep(10);
  }
}

const roomCount = async () => (await matchMaker.query({ name: VILLAGE_ROOM })).length;

describe('발전도 → 열린 방', () => {
  test('9판이면 장식 9개, 10판째에 revealed와 reveal 한 번, 11판째는 그대로', async () => {
    const code = village();
    const a = await join({ code });
    const b = await join({ code });
    const room = serverRoom(a);
    expect(room.state.decorations.toArray()).toEqual([]);
    expect(room.state.code).toBe(code);

    for (let i = 0; i < 9; i++) await play(code);
    expect(room.state.decorations.toArray()).toEqual(decoIds(9));
    expect(room.state.revealed).toBe(false);
    await waitFor(
      () => a.client.state.decorations.length === 9 && b.client.state.decorations.length === 9,
    );

    expect((await play(code)).village).toMatchObject({ plays: 10, revealedNow: true });
    expect(room.state.decorations.toArray()).toEqual(decoIds(10));
    expect(room.state.revealed).toBe(true);
    await waitFor(() => a.reveals.length === 1 && b.reveals.length === 1);
    expect(a.reveals[0]).toEqual({ code });
    await waitFor(() => a.client.state.revealed && b.client.state.revealed);

    await play(code);
    await sleep(150);
    expect(room.state.decorations.toArray()).toEqual(decoIds(10));
    expect(a.reveals).toHaveLength(1);
    expect(b.reveals).toHaveLength(1);
  });

  test('같은 마을의 박승마을 방과 101동 방이 둘 다 갱신되고, 다른 마을·공개 채널은 그대로', async () => {
    // 반전된 마을이어야 101동 방이 열리므로 장식이 덜 찬 상태를 직접 만든다
    const code = village(5, Date.now());
    const other = village(2);
    const town = await join({ code });
    const dong = await join({ code, map: 'dong101' });
    const otherRoom = await join({ code: other });
    const pub = await join({ kind: 'public' });
    expect(serverRoom(dong).state.decorations.toArray()).toEqual(decoIds(5));

    await play(code);
    expect(serverRoom(town).state.decorations.toArray()).toEqual(decoIds(6));
    expect(serverRoom(dong).state.decorations.toArray()).toEqual(decoIds(6));
    expect(serverRoom(otherRoom).state.decorations.toArray()).toEqual(decoIds(2));
    expect(serverRoom(pub).state.decorations.toArray()).toEqual([]);
    expect(serverRoom(pub).state.revealed).toBe(false);
    expect(serverRoom(pub).state.code).toBe('');
  });

  test('구성원이 아닌 주민의 점수는 방에 영향이 없다', async () => {
    const code = village(9);
    const a = await join({ code });
    const res = await play(code, false);
    expect(res.village).toBeUndefined();
    expect(serverRoom(a).state.decorations.toArray()).toEqual(decoIds(9));
    expect(serverRoom(a).state.revealed).toBe(false);
  });

  test('9판인 마을에 점수 두 건이 동시에 와도 반전은 한 번', async () => {
    const code = village(9);
    const a = await join({ code });
    const results = await Promise.all([play(code), play(code)]);
    expect(results.map((r) => r.village?.revealedNow).sort()).toEqual([false, true]);
    expect(getVillage(db, code)?.plays).toBe(11);
    await waitFor(() => a.reveals.length === 1);
    await sleep(150);
    expect(a.reveals).toHaveLength(1);
    expect(serverRoom(a).state.decorations.toArray()).toEqual(decoIds(10));
  });

  test('열린 방이 없는 마을·닫힌 방의 마을에 점수를 내도 DB만 갱신되고 예외가 없다', async () => {
    const lonely = village();
    expect((await play(lonely)).village).toMatchObject({ plays: 1 });

    const code = village();
    const a = await join({ code });
    await a.client.leave();
    await waitFor(() => colyseus.getRoomById(a.client.roomId) === undefined);
    expect((await play(code)).village).toMatchObject({ plays: 1 });
    expect(getVillage(db, code)?.plays).toBe(1);
  });
});

describe('방을 만들 때 복원', () => {
  test('장식·반전 여부를 DB에서 되살린다(닫았다 다시 열어도)', async () => {
    const code = village(3);
    const a = await join({ code });
    expect(serverRoom(a).state.decorations.toArray()).toEqual(decoIds(3));
    expect(serverRoom(a).state.revealed).toBe(false);
    for (let i = 0; i < 8; i++) await play(code);
    await a.client.leave();
    await waitFor(() => colyseus.getRoomById(a.client.roomId) === undefined);

    const again = await join({ code });
    expect(again.client.roomId).not.toBe(a.client.roomId);
    expect(again.client.state.decorations.toArray()).toEqual(decoIds(10));
    expect(again.client.state.revealed).toBe(true);
    expect(again.reveals).toEqual([]);
  });
});

describe('101동 입장', () => {
  test('친구 마을: 반전 전이면 NOT_REVEALED, 반전 뒤엔 입장', async () => {
    const code = village(9);
    expect(await joinError({ code, map: 'dong101' })).toBe('NOT_REVEALED');
    await play(code);
    const dong = await join({ code: code.toLowerCase(), map: 'dong101' });
    expect(dong.client.state.channelLabel).toBe(`101동 · ${code}`);
    expect(dong.client.state.revealed).toBe(true);
  });

  test('공개 채널: revealSeen에 실제로 반전된 마을이 있어야 입장', async () => {
    const revealed = village(10, Date.now());
    const notYet = village(4);
    expect(await joinError({ kind: 'public', map: 'dong101' })).toBe('NOT_REVEALED');
    expect(await joinError({ kind: 'public', map: 'dong101', revealSeen: [] })).toBe(
      'NOT_REVEALED',
    );
    expect(
      await joinError({
        kind: 'public',
        map: 'dong101',
        revealSeen: [notYet, 'ZZZZZZ', 'ABC0DE', '???'],
      }),
    ).toBe('NOT_REVEALED');
    const ok = await join({
      kind: 'public',
      map: 'dong101',
      revealSeen: ['ZZZZZZ', revealed.toLowerCase()],
    });
    expect(ok.client.state.channelLabel).toBe('101동 1채널');
    expect(ok.client.state.revealed).toBe(false);
    expect(ok.client.state.decorations.toArray()).toEqual([]);
  });

  test('박승마을 공개 채널은 revealSeen과 상관없다', async () => {
    const pub = await join({ kind: 'public' });
    expect(pub.client.state.channelLabel).toMatch(/^박승마을 \d+채널$/);
  });
});

describe('친구 마을 정원', () => {
  test('정원이 차면 VILLAGE_FULL이고 같은 마을 방이 하나 더 생기지 않는다', async () => {
    const code = village();
    const clients: Joined[] = [];
    for (let i = 0; i < FRIEND_CAPACITY; i++) clients.push(await join({ code }));
    expect(new Set(clients.map((c) => c.client.roomId)).size).toBe(1);
    const rooms = await roomCount();
    expect(await joinError({ code })).toBe('VILLAGE_FULL');
    expect(await roomCount()).toBe(rooms);
  });

  test('재접속 유예 중인 자리도 찬 것으로 센다', async () => {
    const code = village();
    const clients: Joined[] = [];
    for (let i = 0; i < FRIEND_CAPACITY; i++) clients.push(await join({ code }));
    const dropped = clients[0]!.client;
    dropped.reconnection.enabled = false;
    await dropped.leave(false);
    await sleep(100);
    expect(await joinError({ code })).toBe('VILLAGE_FULL');
  });

  test('다른 맵(101동)은 정원을 따로 센다', async () => {
    const code = village(10, Date.now());
    for (let i = 0; i < FRIEND_CAPACITY; i++) await join({ code });
    const dong = await join({ code, map: 'dong101' });
    expect(dong.client.state.channelLabel).toBe(`101동 · ${code}`);
  });
});
