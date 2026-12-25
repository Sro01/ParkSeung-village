import { defineServer } from '@colyseus/core';
import type { Room as ClientRoom } from '@colyseus/sdk';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import { mapSeats, treatInReach } from '@psv/game-core';
import {
  COCOA_SIPS,
  DEFAULT_OUTFIT,
  FIRE_RADIUS,
  MAPS,
  ROAST_MS,
  VILLAGE_ROOM,
  type JoinOptions,
  type MapId,
  type ServerMessages,
  type Vec2,
} from '@psv/shared';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { getDb, type Db } from '../db/database';
import type { PlayerState, RoomState } from './state';
import { defineVillageRoom, type VillageRoom } from './VillageRoom';

let db: Db;
let colyseus: ColyseusTestServer;

beforeAll(async () => {
  db = getDb(':memory:');
  colyseus = await boot(
    defineServer({
      rooms: {
        [VILLAGE_ROOM]: defineVillageRoom(db, undefined, { endsAt: Date.UTC(2100, 0, 1) }),
      },
      greet: false,
      gracefullyShutdown: false,
    }),
  );
});
afterEach(async () => {
  await colyseus.cleanup();
});
afterAll(async () => {
  await colyseus.shutdown();
  db.close();
});

type Client = ClientRoom<VillageRoom, RoomState>;
const spots = MAPS.xmas.treats!;
const beside = (p: Vec2, d: number): Vec2 => ({ x: p.x + d, z: p.z });
const FAR = beside(spots.fire, FIRE_RADIUS + 5);

let seq = 0;
async function join(map: MapId = 'xmas') {
  const options: JoinOptions = {
    kind: 'public',
    map,
    playerId: `treat-secret-${++seq}`,
    nickname: '주민',
    gender: 'female',
    outfit: { ...DEFAULT_OUTFIT },
    level: 1,
  };
  const client = (await colyseus.sdk.joinOrCreate(VILLAGE_ROOM, options)) as Client;
  const eaten: ServerMessages['treatEaten'][] = [];
  client.onMessage('*', (type: string | number, message: never) => {
    if (type === 'treatEaten') eaten.push(message);
  });
  await client.waitForInitialState();
  const room = colyseus.getRoomById(client.roomId) as unknown as VillageRoom;
  let now = Date.now();
  room.autoTick = false;
  room.now = () => now;
  const me = room.state.players.get(client.sessionId)!;
  return {
    client,
    room,
    me,
    eaten,
    id: client.sessionId,
    at: (p: Vec2) => Object.assign(me, { x: p.x, z: p.z }),
    skip(ms: number) {
      now += ms;
      room.treats.roast();
    },
    /** 처리될 때까지 기다린다. 빈도 제한에 안 걸리게 시계를 1초 보낸다 */
    async send(type: string, message?: unknown) {
      now += 1000;
      client.send(type, message);
      await room.waitForMessage(type);
    },
  };
}
const held = (p: PlayerState) => [p.treat, p.treatLevel];

describe('마시멜로', () => {
  test('불 곁에서만 꺼내고, 곁에 있는 동안만 구워지며, 새까매지면 타이머가 멈춘다', async () => {
    const a = await join();
    a.at(FAR);
    await a.send('takeTreat', { kind: 'marshmallow' });
    expect(held(a.me)).toEqual(['', 0]);
    expect(a.room.treats.ticking).toBe(false);

    a.at(beside(spots.fire, FIRE_RADIUS));
    await a.send('takeTreat', { kind: 'marshmallow' });
    expect(held(a.me)).toEqual(['marshmallow', 0]);
    expect(a.room.treats.ticking).toBe(true);
    a.skip(ROAST_MS / 2);
    expect(a.me.treatLevel).toBe(50);
    a.at(FAR);
    a.skip(ROAST_MS);
    expect(a.me.treatLevel).toBe(50);
    a.at(beside(spots.fire, 2));
    a.skip(ROAST_MS);
    expect(a.me.treatLevel).toBe(100);
    expect(a.room.treats.ticking).toBe(false);
  });

  test('먹으면 먹기 직전까지 구운 정도를 모두에게 알리고 빈손이 된다', async () => {
    const b = await join();
    // 방의 시계는 마지막에 들어온 쪽이 돌린다
    const a = await join();
    a.at(beside(spots.fire, 2));
    await a.send('takeTreat', { kind: 'marshmallow' });
    a.skip(ROAST_MS / 2);
    // send가 보내는 1초도 구워진다
    await a.send('eatTreat');
    const level = Math.floor(50 + (1000 / ROAST_MS) * 100);
    expect(held(a.me)).toEqual(['', 0]);
    await vi.waitFor(() => expect(b.eaten).toEqual([{ from: a.id, kind: 'marshmallow', level }]));
    await a.send('eatTreat');
    expect(a.room.treats.ticking).toBe(false);
    expect(a.eaten).toHaveLength(1);
  });

  test('불을 둘러싼 의자에 앉은 채 꺼내고 굽는다', async () => {
    const a = await join();
    const seats = mapSeats(MAPS.xmas).filter((s) => treatInReach(spots, 'marshmallow', s));
    expect(seats.length).toBeGreaterThan(0);
    for (const seat of seats) {
      a.at(FAR);
      a.me.seat = seat.key;
      await a.send('takeTreat', { kind: 'marshmallow' });
      a.skip(ROAST_MS / 4);
      expect(held(a.me)).toEqual(['marshmallow', 25]);
      expect(a.me.seat).toBe(seat.key);
      await a.send('stowTreat');
      expect(held(a.me)).toEqual(['', 0]);
    }
  });
});

test('핫초코는 가판대 곁에서 받아 어디서나 정한 모금만큼 마시고, 첫 모금에 몸의 눈이 녹는다', async () => {
  const a = await join();
  const b = await join();
  a.at(FAR);
  b.at(beside(FAR, 3));
  a.client.send('throwSnow', { ry: Math.PI / 2, lift: 0 });
  await a.room.waitForMessage('throwSnow');
  const later = a.room.now() + 400;
  a.room.now = () => later;
  a.room.snow!.tick();
  expect(b.me.snowed).toBe(1);
  b.at(spots.cocoa);
  b.room.now = () => later + 1000;
  b.client.send('takeTreat', { kind: 'cocoa' });
  await b.room.waitForMessage('takeTreat');
  expect(held(b.me)).toEqual(['cocoa', COCOA_SIPS]);
  expect(b.room.treats.ticking).toBe(false);
  b.at(FAR);
  for (let left = COCOA_SIPS - 1; left >= 0; left--) {
    const at = later + 2000 + (COCOA_SIPS - left) * 1000;
    b.room.now = () => at;
    b.client.send('eatTreat');
    await b.room.waitForMessage('eatTreat');
    expect(held(b.me)).toEqual(left > 0 ? ['cocoa', left] : ['', 0]);
    expect(b.me.snowed).toBe(0);
  }
});

describe('손이 비어야 하는 때', () => {
  test('얼거나 쫓기거나 안고 있거나 굴리는 중, 이미 들고 있으면 받지 못한다', async () => {
    const a = await join();
    a.at(beside(spots.fire, 2));
    for (const busy of [{ frozen: true }, { chased: true }, { exclusive: 'hold' }, { roll: 0.3 }]) {
      Object.assign(a.me, busy);
      await a.send('takeTreat', { kind: 'marshmallow' });
      expect(held(a.me)).toEqual(['', 0]);
      Object.assign(a.me, { frozen: false, chased: false, exclusive: '', roll: 0 });
    }
    a.at(spots.cocoa);
    await a.send('takeTreat', { kind: 'cocoa' });
    a.at(beside(spots.fire, 2));
    await a.send('takeTreat', { kind: 'marshmallow' });
    expect(a.me.treat).toBe('cocoa');
  });

  test('눈을 던지거나 굴리기 시작하면 간식을 치운다. 던지지 못했으면 그대로 든다', async () => {
    const a = await join();
    const take = async () => {
      a.at(spots.cocoa);
      await a.send('takeTreat', { kind: 'cocoa' });
      expect(a.me.treat).toBe('cocoa');
    };
    await take();
    a.at(beside(spots.fire, 2));
    await a.send('throwSnow', { ry: 0, lift: 0 });
    expect(a.me.treat).toBe('cocoa');
    a.at(FAR);
    await a.send('throwSnow', { ry: 0, lift: 0 });
    expect(a.me.treat).toBe('');
    await take();
    await a.send('rollSnow');
    expect(a.me.roll).toBeGreaterThan(0);
    expect(a.me.treat).toBe('');
  });

  test('연결이 끊기면 치우고, 간식이 없는 맵에서는 받지 못한다', async () => {
    const a = await join();
    await join();
    a.at(beside(spots.fire, 2));
    await a.send('takeTreat', { kind: 'marshmallow' });
    a.client.reconnection.enabled = false;
    await a.client.leave(false);
    await vi.waitFor(() => expect(held(a.me)).toEqual(['', 0]));
    expect(a.room.treats.ticking).toBe(false);

    const p = await join('parkseung');
    p.at(spots.fire);
    await p.send('takeTreat', { kind: 'marshmallow' });
    await p.send('takeTreat', { kind: 'cocoa' });
    expect(held(p.me)).toEqual(['', 0]);
  });
});
