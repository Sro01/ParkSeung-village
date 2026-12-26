import { defineServer } from '@colyseus/core';
import type { Room as ClientRoom } from '@colyseus/sdk';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import { JUMP_MS } from '@psv/game-core';
import { DEFAULT_OUTFIT, VILLAGE_ROOM, type JoinOptions, type ServerMessages } from '@psv/shared';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { getDb, type Db } from '../db/database';
import type { PlayerState, RoomState } from './state';
import { defineVillageRoom, type VillageRoom } from './VillageRoom';

let db: Db;
let colyseus: ColyseusTestServer;

beforeAll(async () => {
  db = getDb(':memory:');
  colyseus = await boot(
    defineServer({
      rooms: { [VILLAGE_ROOM]: defineVillageRoom(db) },
      greet: false,
      gracefullyShutdown: false,
    }),
  );
});
afterAll(async () => {
  await colyseus.shutdown();
  db.close();
});

type Client = ClientRoom<VillageRoom, RoomState>;

async function join(playerId: string) {
  const options: JoinOptions = {
    kind: 'public',
    map: 'parkseung',
    playerId,
    nickname: '주민',
    gender: 'female',
    outfit: { ...DEFAULT_OUTFIT },
    level: 1,
  };
  const client = (await colyseus.sdk.joinOrCreate(VILLAGE_ROOM, options)) as Client;
  const jumps: ServerMessages['jump'][] = [];
  client.onMessage('*', (type: string | number, message: never) => {
    if (type === 'jump') jumps.push(message);
  });
  await client.waitForInitialState();
  return { client, jumps };
}

test('점프를 남들에게만 알리고 시각을 기억하며, 뛸 수 없는 때와 공중에서 온 것은 버린다', async () => {
  const a = await join('jump-secret-1');
  const b = await join('jump-secret-2');
  const room = colyseus.getRoomById(a.client.roomId) as unknown as VillageRoom;
  let now = Date.now() + 10_000;
  room.autoTick = false;
  room.now = () => now;
  const id = a.client.sessionId;
  const me = room.state.players.get(id)!;
  const jumpedAt = () => room.members.get(id)!.jumpedAt;
  const send = async (afterMs: number) => {
    now += afterMs;
    a.client.send('jump');
    await room.waitForMessage('jump');
  };

  await send(0);
  const first = now;
  expect(jumpedAt()).toBe(first);
  await send(JUMP_MS / 2);
  expect(jumpedAt()).toBe(first);
  await send(JUMP_MS / 2);
  const second = now;
  expect(jumpedAt()).toBe(second);

  const blocked: Partial<PlayerState>[] = [
    { frozen: true },
    { roll: 0.3 },
    { treat: 'marshmallow' },
    { exclusive: 'hold' },
    { seat: 'bench' },
  ];
  for (const patch of blocked) {
    const before = { ...Object.fromEntries(Object.keys(patch).map((k) => [k, me[k as 'seat']])) };
    Object.assign(me, patch);
    await send(2000);
    expect(jumpedAt(), JSON.stringify(patch)).toBe(second);
    Object.assign(me, before);
  }
  me.treat = 'cocoa';
  await send(2000);
  expect(jumpedAt()).toBe(now);

  await vi.waitFor(() => expect(b.jumps).toEqual([{ from: id }, { from: id }, { from: id }]));
  expect(a.jumps).toEqual([]);
});
