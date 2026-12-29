import { defineServer, matchMaker, type AuthContext } from '@colyseus/core';
import type { Room as ClientRoom } from '@colyseus/sdk';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import { mapSeats } from '@psv/game-core';
import {
  GROUND_SEAT,
  CHASE_SPEED_FACTOR,
  createProgress,
  DEFAULT_HOME_STYLE,
  DEFAULT_OUTFIT,
  isWalkable,
  MAP_COORD_MAX,
  MAPS,
  PLAYER_WALK_SPEED,
  ROOM_CLOSE_REPLACED,
  VILLAGE_ROOM,
  type JoinOptions,
  type PlacedFurniture,
  type Vec2,
} from '@psv/shared';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { getDb, type Db } from '../db/database';
import { claimHouse } from '../db/houses';
import { putPlayerProgress } from '../db/players';
import { addVillageMember, createVillage, villageCodesOf } from '../db/villages';
import { homeIdOf } from '../homeId';
import { CODE_GUESS_RULES, KeyedLimiter, PEER_ADDRESS_HEADER } from '../rateLimit';
import { COORD_LIMIT, type RoomState } from './state';
import { defineVillageRoom, type VillageRoom } from './VillageRoom';

/** 상태의 자리는 1/512m 칸이라 7.2가 딱 떨어지지 않는다 */
const HOME_DOOR = {
  x: expect.closeTo(MAPS.myroom.spawn.x, 2) as number,
  z: expect.closeTo(MAPS.myroom.spawn.z, 2) as number,
};

let db: Db;
let colyseus: ColyseusTestServer;
// REST와 함께 쓰는 대입 실패 계수(실서버는 index.ts가 같은 것을 둘에 넘긴다)
const codeGuesses = new KeyedLimiter(CODE_GUESS_RULES);

beforeAll(async () => {
  db = getDb(':memory:');
  colyseus = await boot(
    defineServer({
      rooms: { [VILLAGE_ROOM]: defineVillageRoom(db, { codeGuesses, trustProxy: false }) },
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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let seq = 0;
function options(patch: Partial<JoinOptions> & Record<string, unknown> = {}) {
  seq += 1;
  return {
    kind: 'public',
    map: 'parkseung',
    playerId: `secret-player-${seq}`,
    nickname: '주민',
    gender: 'female',
    outfit: { ...DEFAULT_OUTFIT },
    level: 1,
    ...patch,
  };
}

type Client = ClientRoom<VillageRoom, RoomState>;

async function join(patch: Partial<JoinOptions> & Record<string, unknown> = {}): Promise<Client> {
  const client = (await colyseus.sdk.joinOrCreate(VILLAGE_ROOM, options(patch))) as Client;
  await client.waitForInitialState();
  return client;
}

const serverRoom = (client: Client) =>
  colyseus.getRoomById(client.roomId) as unknown as VillageRoom;

async function joinError(patch: Partial<JoinOptions> & Record<string, unknown>): Promise<string> {
  try {
    await colyseus.sdk.joinOrCreate(VILLAGE_ROOM, options(patch));
  } catch (e) {
    return (e as Error).message;
  }
  return 'joined';
}

/** 다시 붙다가 입장 확인을 보내기 전에 또 끊긴다 */
function halfReconnect(client: Client): Promise<void> {
  const { port } = (colyseus.sdk as unknown as { settings: { port: number } }).settings;
  const token = client.reconnectionToken.split(':')[1];
  const query = `sessionId=${client.sessionId}&reconnectionToken=${token}`;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/x/${client.roomId}?${query}`);
  return new Promise((resolve, reject) => {
    ws.onmessage = () => ws.close();
    ws.onclose = () => resolve();
    ws.onerror = () => reject(new Error('붙지 못했다'));
  });
}

function received<T>(client: Client, type: string): T[] {
  const list: T[] = [];
  client.onMessage(type, (m: T) => list.push(m));
  return list;
}

const villageCount = () =>
  db.prepare<[], { n: number }>('SELECT COUNT(*) AS n FROM villages').get()?.n;

describe('입장', () => {
  test('공개 채널은 20명까지 한 방, 21번째는 새 방', async () => {
    const clients: Client[] = [];
    for (let i = 0; i < 21; i++) clients.push(await join());
    const first = clients[0]!;
    const last = clients[20]!;
    expect(new Set(clients.slice(0, 20).map((c) => c.roomId)).size).toBe(1);
    expect(last.roomId).not.toBe(first.roomId);
    expect(serverRoom(first).state.players.size).toBe(20);
    expect(serverRoom(first).state.channelLabel).toBe('박승마을 1채널');
    expect(serverRoom(last).state.channelLabel).toBe('박승마을 2채널');
  });

  test('맵이 다르면 다른 공개 채널', async () => {
    const a = await join({ map: 'parkseung' });
    const b = await join({ map: 'dong101' });
    expect(a.roomId).not.toBe(b.roomId);
    expect(serverRoom(b).state.channelLabel).toBe('101동 1채널');
  });

  test('친구 마을: 없는 코드·형식이 틀린 코드는 NO_VILLAGE이고 마을이 생기지 않는다', async () => {
    const before = villageCount();
    expect(await joinError({ kind: 'friend', code: 'ZZZZZZ' })).toBe('NO_VILLAGE');
    expect(await joinError({ kind: 'friend', code: 'ABC0DE' })).toBe('NO_VILLAGE');
    expect(await joinError({ kind: 'friend' })).toBe('NO_VILLAGE');
    expect(villageCount()).toBe(before);
  });

  test('없는 마을 입장이 1분 10번을 넘으면 RATE_LIMITED(맞는 코드도), 공개 채널은 그대로', async () => {
    const code = createVillage(db, 'owner', Date.now(), Math.random);
    const playerId = 'guesser-by-player';
    for (let i = 0; i < 10; i++) {
      expect(await joinError({ kind: 'friend', code: 'ZZZZZZ', playerId })).toBe('NO_VILLAGE');
    }
    expect(await joinError({ kind: 'friend', code, playerId })).toBe('RATE_LIMITED');
    expect(await joinError({ kind: 'friend', code: 'ZZZZZZ', playerId })).toBe('RATE_LIMITED');
    const pub = await join({ playerId });
    expect(pub.roomId).toBeTruthy();
  });

  test('주소를 알면 playerId를 바꿔도 막히고, REST에서 쌓인 실패도 함께 센다', async () => {
    const headers = colyseus.sdk.http.options;
    try {
      headers.headers = { [PEER_ADDRESS_HEADER]: '203.0.113.7' };
      for (let i = 0; i < 10; i++) {
        expect(await joinError({ kind: 'friend', code: 'ZZZZZZ' })).toBe('NO_VILLAGE');
      }
      expect(await joinError({ kind: 'friend', code: 'ZZZZZZ' })).toBe('RATE_LIMITED');

      const now = Date.now();
      for (let i = 0; i < 10; i++) codeGuesses.take('203.0.113.9', now);
      headers.headers = { [PEER_ADDRESS_HEADER]: '203.0.113.9' };
      const code = createVillage(db, 'owner', Date.now(), Math.random);
      expect(await joinError({ kind: 'friend', code })).toBe('RATE_LIMITED');
    } finally {
      headers.headers = {};
    }
  });

  test('친구 마을: 소문자·하이픈 코드도 같은 방, 입장하면 구성원으로 기록', async () => {
    const code = createVillage(db, 'owner', Date.now(), Math.random);
    const messy = `${code.slice(0, 3).toLowerCase()}-${code.slice(3)}`;
    const a = await join({ kind: 'friend', code: messy, playerId: 'friend-a' });
    const b = await join({ kind: 'friend', code, playerId: 'friend-b' });
    expect(a.roomId).toBe(b.roomId);
    expect(serverRoom(a).state.players.size).toBe(2);
    expect(serverRoom(a).state.channelLabel).toBe(`박승마을 · ${code}`);
    expect(villageCodesOf(db, 'friend-a')).toEqual([code]);
    expect(villageCodesOf(db, 'friend-b')).toEqual([code]);
  });

  test('공개 채널과 친구 마을은 섞이지 않는다', async () => {
    const code = createVillage(db, 'owner', Date.now(), Math.random);
    const pub = await join();
    const friend = await join({ kind: 'friend', code });
    expect(pub.roomId).not.toBe(friend.roomId);
  });

  test('금칙어 닉네임·없는 옷·성별에 안 맞는 옷·잘못된 단계는 BAD_OPTIONS', async () => {
    expect(await joinError({ nickname: '박씅질' })).toBe('BAD_OPTIONS');
    expect(await joinError({ nickname: '시발' })).toBe('BAD_OPTIONS');
    expect(await joinError({ outfit: { ...DEFAULT_OUTFIT, top: 'top_gold' } })).toBe('BAD_OPTIONS');
    expect(
      await joinError({
        gender: 'male',
        outfit: { ...DEFAULT_OUTFIT, bottom: 'bottom_skirt_pink' },
      }),
    ).toBe('BAD_OPTIONS');
    expect(await joinError({ level: 9 })).toBe('BAD_OPTIONS');
    expect(await joinError({ playerId: '' })).toBe('BAD_OPTIONS');
  });

  test('PlayerState는 공개 id(세션 id)로, 원본 playerId는 상태 어디에도 없다', async () => {
    const a = await join({ playerId: 'very-secret-id-1234', nickname: '  고양이집사 ' });
    const room = serverRoom(a);
    const me = room.state.players.get(a.sessionId);
    expect(me?.id).toBe(a.sessionId);
    expect(me?.nickname).toBe('고양이집사');
    expect(JSON.stringify(room.state.toJSON())).not.toContain('very-secret-id');
    expect(JSON.stringify(a.state.toJSON())).not.toContain('very-secret-id');
  });

  test('스폰 위치는 통행 가능한 칸', async () => {
    const a = await join();
    const me = serverRoom(a).state.players.get(a.sessionId)!;
    expect(isWalkable(MAPS.parkseung, { x: me.x, z: me.z })).toBe(true);
  });

  test('노출 부위는 클라 신고가 아니라 옷으로 서버가 계산', async () => {
    const a = await join({
      outfit: { top: 'top_short_white', bottom: 'bottom_basic', hat: null },
      exposed: ['neck', 'leftLeg'],
    });
    expect(serverRoom(a).members.get(a.sessionId)?.exposed).toEqual(['leftArm', 'rightArm']);
  });
});

/** 같은 줄에서 연속으로 통행 가능한 len칸이 있는 지점(칸 가운데). */
function openRun(len: number): Vec2 {
  const map = MAPS.parkseung;
  for (let cz = 0; cz < map.blocked.length; cz++) {
    const row = map.blocked[cz] ?? '';
    const start = row.indexOf('.'.repeat(len));
    if (start >= 0) return { x: start + 0.5, z: cz + 0.5 };
  }
  throw new Error('통행 가능한 줄 없음');
}

/** 양옆은 통행 가능하고 가운데 한 칸만 막힌 곳(얇은 벽). */
function thinWall(): Vec2 {
  const map = MAPS.parkseung;
  for (let cz = 0; cz < map.blocked.length; cz++) {
    const row = map.blocked[cz] ?? '';
    const i = row.indexOf('.#.');
    if (i >= 0) return { x: i + 1.5, z: cz + 0.5 };
  }
  throw new Error('얇은 벽 없음');
}

test('모든 맵의 자리는 상태에 싣는 좌표 범위 안이다', () => {
  expect(MAP_COORD_MAX).toBeLessThan(COORD_LIMIT);
});

describe('이동', () => {
  async function placed(at: Vec2) {
    const a = await join();
    const room = serverRoom(a);
    const me = room.state.players.get(a.sessionId)!;
    me.x = at.x;
    me.z = at.z;
    return { a, room, me };
  }

  test('걷는 속도 안의 이동은 반영', async () => {
    const start = openRun(4);
    const { a, room, me } = await placed(start);
    await sleep(300);
    a.send('move', { x: start.x + 0.8, z: start.z, ry: 1.5 });
    await room.waitForMessage('move');
    expect(me.x).toBeCloseTo(start.x + 0.8, 2);
    expect(me.ry).toBeCloseTo(1.5, 3);
  });

  test('벽에 바짝 붙어 걸어도 막힌 칸에 선 것이 되지 않는다', async () => {
    const wall = thinWall();
    // 상태에 실리는 칸(2mm)의 끝이라 반올림하면 벽 칸이 되는 자리
    const x = wall.x - 0.5 - 0.0004;
    const { a, room, me } = await placed({ x: wall.x - 1, z: wall.z });
    const corrections = received(a, 'position');
    await sleep(300);
    for (const z of [wall.z, wall.z + 0.2, wall.z + 0.4]) {
      a.send('move', { x, z, ry: 0 });
      await room.waitForMessage('move');
    }
    await sleep(50);
    expect(corrections).toEqual([]);
    expect(isWalkable(MAPS.parkseung, me)).toBe(true);
    expect(me.z).toBeCloseTo(wall.z + 0.4, 2);
  });

  test('순간이동은 거부하고 서버 위치를 그 주민에게 다시 알려 준다', async () => {
    const start = openRun(40);
    const { a, room, me } = await placed(start);
    const corrections = received<{ x: number; z: number }>(a, 'position');
    await sleep(200);
    a.send('move', { x: start.x + 30, z: start.z, ry: 0 });
    await room.waitForMessage('move');
    await sleep(50);
    expect(me.x).toBeCloseTo(start.x, 3);
    expect(corrections).toHaveLength(1);
    expect(corrections[0]?.x).toBeCloseTo(start.x, 3);
  });

  test('막힌 칸·벽을 넘는 이동은 거부', async () => {
    const wall = thinWall();
    const { a, room, me } = await placed({ x: wall.x - 1, z: wall.z });
    await sleep(600);
    a.send('move', { x: wall.x, z: wall.z, ry: 0 });
    await room.waitForMessage('move');
    expect(me.x).toBeCloseTo(wall.x - 1, 3);
    a.send('move', { x: wall.x + 1, z: wall.z, ry: 0 });
    await room.waitForMessage('move');
    expect(me.x).toBeCloseTo(wall.x - 1, 3);
  });

  test('ry는 ±2π 밖이면 메시지째 버리고, 안이면 [-π, π]로 접어 모두에게 유한한 값', async () => {
    const start = openRun(4);
    const { a, room, me } = await placed(start);
    const observer = await join();
    await sleep(300);
    for (const ry of [1e308, -1e300, 3.5e38]) {
      a.send('move', { x: start.x + 0.1, z: start.z, ry });
      await room.waitForMessage('move');
      expect(me.x).toBeCloseTo(start.x, 3);
      expect(me.ry).toBe(0);
    }
    a.send('move', { x: start.x + 0.1, z: start.z, ry: 1.5 * Math.PI });
    await room.waitForMessage('move');
    expect(me.ry).toBeCloseTo(-0.5 * Math.PI, 5);
    await sleep(150);
    const seen = observer.state.players.get(a.sessionId);
    expect(Number.isFinite(seen?.ry)).toBe(true);
    expect(seen?.ry).toBeCloseTo(-0.5 * Math.PI, 4);
  });

  test('맵 밖 좌표는 거부', async () => {
    const start = openRun(2);
    const { a, room, me } = await placed(start);
    a.send('move', { x: -0.1, z: start.z, ry: 0 });
    await room.waitForMessage('move');
    expect(me.x).toBeCloseTo(start.x, 3);
  });

  test('추격 중에는 속도 상한이 0.6배', async () => {
    // 1초 거리 예산: 추격 중 상한(걷기 속도 × 0.6)은 넘고 평소 상한(걷기 속도)은 안 넘는 거리
    const dist = PLAYER_WALK_SPEED * (CHASE_SPEED_FACTOR + 1) * 0.5 * 1.25;
    const start = openRun(Math.ceil(dist) + 2);
    const { a, room, me } = await placed(start);
    me.chased = true;
    await sleep(1000);
    a.send('move', { x: start.x + dist, z: start.z, ry: 0 });
    await room.waitForMessage('move');
    expect(me.x).toBeCloseTo(start.x, 3);
    me.chased = false;
    await sleep(1000);
    a.send('move', { x: start.x + dist, z: start.z, ry: 0 });
    await room.waitForMessage('move');
    expect(me.x).toBeCloseTo(start.x + dist, 3);
  });

  test('모양이 틀린 메시지·모르는 메시지에도 방과 연결이 살아 있다', async () => {
    const start = openRun(3);
    const { a, room, me } = await placed(start);
    for (const payload of [undefined, 'x', { x: 'a', z: 1, ry: 0 }, { x: 1 }, [1, 2, 3]]) {
      a.send('move', payload);
    }
    a.send('chat', 12);
    a.send('phrase', { id: { nested: true } });
    a.send('hack', { all: true });
    await sleep(300);
    a.send('move', { x: start.x + 0.5, z: start.z, ry: 0 });
    await room.waitForMessage('move');
    expect(me.x).toBeCloseTo(start.x + 0.5, 3);
    expect(room.clients).toHaveLength(1);
  });
});

describe('벤치·그네에 앉기', () => {
  test.each([
    ['parkseung', 'sit'],
    ['dong101', 'sit'],
    ['dong101', 'swing'],
  ] as const)('%s(%s): 두 자리에 한 명씩, 손이 닿을 때만, 움직이면 일어난다', async (map, pose) => {
    const a = await join({ map });
    const b = await join({ map });
    const room = serverRoom(a);
    let now = Date.now();
    room.now = () => now;
    room.autoTick = false;
    const send = async (c: Client, type: string, message: unknown) => {
      now += 1000;
      c.send(type, message);
      await room.waitForMessage(type);
    };
    const [one, two] = mapSeats(MAPS[map]).filter((s) => s.pose === pose);
    const [pa, pb] = [a, b].map((c) => room.state.players.get(c.sessionId)!);
    if (!one || !two || !pa || !pb) throw new Error('자리나 주민이 없다');
    const front = (s: Vec2, d: number) => ({
      x: s.x + Math.sin(one.ry) * d,
      z: s.z + Math.cos(one.ry) * d,
    });
    Object.assign(pa, front(one, 3));
    await send(a, 'seat', { seat: one.key });
    await send(a, 'seat', { seat: 'prop:9999:0' });
    await send(a, 'seat', { seat: 'furn_sofa:0' });
    expect(pa.seat).toBe('');

    const stand = front(one, 1.6);
    Object.assign(pa, stand);
    Object.assign(pb, front(two, 1.6));
    await send(a, 'seat', { seat: one.key });
    expect(pa.seat).toBe(one.key);
    expect(pa.x).toBeCloseTo(stand.x, 3);
    await send(b, 'seat', { seat: one.key });
    expect(pb.seat).toBe('');
    await send(b, 'seat', { seat: two.key });
    expect([pa.seat, pb.seat]).toEqual([one.key, two.key]);
    await send(a, 'move', { ...stand, ry: 0 });
    expect(pa.seat).toBe('');

    // 끊긴 사람의 자리는 바로 빈다
    b.reconnection.enabled = false;
    await b.leave(false);
    await sleep(100);
    await send(a, 'seat', { seat: two.key });
    expect(pa.seat).toBe(two.key);
  });

  test('바닥에는 어디서나 여럿이 앉고, 움직이거나 null이면 일어나고, 쫓기거나 얼면 못 앉는다', async () => {
    const a = await join();
    const b = await join();
    const room = serverRoom(a);
    let now = Date.now();
    room.now = () => now;
    room.autoTick = false;
    const send = async (c: Client, type: string, message: unknown) => {
      now += 1000;
      c.send(type, message);
      await room.waitForMessage(type);
    };
    const [pa, pb] = [a, b].map((c) => room.state.players.get(c.sessionId)!);
    if (!pa || !pb) throw new Error('주민이 없다');
    await send(a, 'seat', { seat: GROUND_SEAT });
    await send(b, 'seat', { seat: GROUND_SEAT });
    expect([pa.seat, pb.seat]).toEqual([GROUND_SEAT, GROUND_SEAT]);
    // 이모티콘으로는 일어나지 않는다
    await send(a, 'emote', { id: 'wave' });
    expect([pa.emote, pa.seat]).toEqual(['wave', GROUND_SEAT]);
    await send(a, 'move', { x: pa.x, z: pa.z, ry: 0 });
    await send(b, 'seat', { seat: null });
    expect([pa.seat, pb.seat]).toEqual(['', '']);
    pa.chased = true;
    pb.frozen = true;
    await send(a, 'seat', { seat: GROUND_SEAT });
    await send(b, 'seat', { seat: GROUND_SEAT });
    expect([pa.seat, pb.seat]).toEqual(['', '']);
  });
});

describe('이모티콘·문구·채팅', () => {
  test('이모티콘은 정의된 id만 상태에 반영', async () => {
    const a = await join();
    const room = serverRoom(a);
    a.send('emote', { id: 'bomb' });
    await room.waitForMessage('emote');
    expect(room.state.players.get(a.sessionId)?.emote).toBe('');
    a.send('emote', { id: 'heart' });
    await room.waitForMessage('emote');
    const me = room.state.players.get(a.sessionId)!;
    expect(me.emote).toBe('heart');
    expect(me.emoteAt).toBeGreaterThan(0);
  });

  test('문구는 공개 id로 방 전체에 전달, 도배는 버스트 3에서 끊긴다', async () => {
    const a = await join();
    const b = await join();
    expect(b.roomId).toBe(a.roomId);
    const got = received<{ from: string; id: string }>(b, 'phrase');
    for (let i = 0; i < 10; i++) a.send('phrase', { id: 'meow' });
    a.send('phrase', { id: '없는문구' });
    await sleep(300);
    expect(got).toEqual([
      { from: a.sessionId, id: 'meow' },
      { from: a.sessionId, id: 'meow' },
      { from: a.sessionId, id: 'meow' },
    ]);
    await sleep(1000);
    a.send('phrase', { id: 'hi' });
    await sleep(150);
    expect(got.at(-1)).toEqual({ from: a.sessionId, id: 'hi' });
  });

  test('공개 채널의 자유 채팅은 무시', async () => {
    const a = await join();
    const b = await join();
    const got = received(b, 'chat');
    a.send('chat', { text: '안녕하세요' });
    await sleep(300);
    expect(got).toEqual([]);
  });

  test('친구 마을 채팅은 정리해서 전달, 빈 글·긴 글·1.5초 안의 연속은 버린다', async () => {
    const code = createVillage(db, 'owner', Date.now(), Math.random);
    const a = await join({ kind: 'friend', code });
    const b = await join({ kind: 'friend', code });
    const got = received<{ from: string; text: string }>(b, 'chat');
    a.send('chat', { text: '   ' });
    a.send('chat', { text: '가'.repeat(61) });
    a.send('chat', { text: '  안녕​ 이장님\n ' });
    a.send('chat', { text: '바로 또' });
    await sleep(300);
    expect(got).toEqual([{ from: a.sessionId, text: '안녕 이장님' }]);
    await sleep(1400);
    a.send('chat', { text: '이제 됨' });
    await sleep(150);
    expect(got.at(-1)).toEqual({ from: a.sessionId, text: '이제 됨' });
  });
});

describe('프로필', () => {
  test('옷·단계를 바꾸면 상태와 노출 부위가 갱신, 틀린 값은 무시', async () => {
    const a = await join({ gender: 'male' });
    const room = serverRoom(a);
    a.send('profile', {
      outfit: { top: 'top_vneck_short', bottom: 'bottom_short_gym', hat: 'hat_straw' },
      level: 4,
    });
    await room.waitForMessage('profile');
    const me = room.state.players.get(a.sessionId)!;
    expect([me.outfitTop, me.outfitBottom, me.outfitHat, me.level]).toEqual([
      'top_vneck_short',
      'bottom_short_gym',
      'hat_straw',
      4,
    ]);
    expect(room.members.get(a.sessionId)?.exposed).toEqual([
      'leftArm',
      'rightArm',
      'leftLeg',
      'rightLeg',
      'neck',
    ]);

    a.send('profile', { outfit: { ...DEFAULT_OUTFIT, bottom: 'bottom_skirt_pink' }, level: 4 });
    await room.waitForMessage('profile');
    a.send('profile', { outfit: DEFAULT_OUTFIT, level: 99 });
    await room.waitForMessage('profile');
    expect(me.outfitBottom).toBe('bottom_short_gym');
    expect(me.level).toBe(4);
  });

  test('성별을 바꾸면 상태가 갱신되고, 성별 전용 옷은 새 성별 기준으로 검사한다', async () => {
    const a = await join({ gender: 'female' });
    const room = serverRoom(a);
    const me = room.state.players.get(a.sessionId)!;
    // 치마를 입은 채 남자로 바꾸려 하면 버린다
    a.send('profile', { outfit: { ...DEFAULT_OUTFIT, bottom: 'bottom_skirt_pink' }, level: 1 });
    await room.waitForMessage('profile');
    expect(me.outfitBottom).toBe('bottom_skirt_pink');
    a.send('profile', {
      outfit: { ...DEFAULT_OUTFIT, bottom: 'bottom_skirt_pink' },
      level: 1,
      gender: 'male',
    });
    await room.waitForMessage('profile');
    expect([me.gender, me.outfitBottom]).toEqual(['female', 'bottom_skirt_pink']);

    a.send('profile', {
      outfit: { ...DEFAULT_OUTFIT, bottom: 'bottom_short_gym' },
      level: 1,
      gender: 'male',
    });
    await room.waitForMessage('profile');
    expect([me.gender, me.outfitBottom]).toEqual(['male', 'bottom_short_gym']);
    expect(room.members.get(a.sessionId)?.exposed).toContain('leftLeg');
    // 성별 없이 오면 지금 성별(남) 기준
    a.send('profile', { outfit: { ...DEFAULT_OUTFIT, bottom: 'bottom_skirt_pink' }, level: 1 });
    await room.waitForMessage('profile');
    expect([me.gender, me.outfitBottom]).toEqual(['male', 'bottom_short_gym']);
  });
});

describe('재접속·중복 입장', () => {
  test('연결이 끊겨도 유예 동안 PlayerState가 남고, 재접속하면 같은 것 1개', async () => {
    const a = await join();
    a.reconnection.enabled = false;
    const room = serverRoom(a);
    const me = room.state.players.get(a.sessionId)!;
    me.x += 0.5;
    const token = a.reconnectionToken;
    await a.leave(false);
    await sleep(150);
    expect(room.state.players.size).toBe(1);
    const back = await colyseus.sdk.reconnect(token);
    await sleep(100);
    expect(back.sessionId).toBe(a.sessionId);
    expect(room.state.players.size).toBe(1);
    expect(room.state.players.get(back.sessionId)).toBe(me);
  });

  test('다시 붙다가 입장 확인 전에 또 끊겨도 자리가 남는다', async () => {
    const a = await join();
    a.reconnection.enabled = false;
    const room = serverRoom(a);
    const me = room.state.players.get(a.sessionId)!;
    await a.leave(false);
    await sleep(100);
    await halfReconnect(a);
    await sleep(100);
    expect(room.reconnecting).toBe(1);
    const back = await colyseus.sdk.reconnect(a.reconnectionToken);
    await sleep(100);
    expect(room.state.players.get(back.sessionId)).toBe(me);
    expect(room.members.get(back.sessionId)?.connected).toBe(true);
    expect(room.reconnecting).toBe(0);
  });

  test('유예가 지나면 제거', async () => {
    const a = await join();
    const b = await join();
    a.reconnection.enabled = false;
    const room = serverRoom(a);
    room.reconnectGraceSec = 0.2;
    await a.leave(false);
    await sleep(100);
    expect(room.state.players.size).toBe(2);
    expect(room.reconnecting).toBe(1);
    await sleep(500);
    expect(room.state.players.size).toBe(1);
    expect(room.reconnecting).toBe(0);
    expect(room.state.players.has(b.sessionId)).toBe(true);
  });

  test('스스로 나가면 바로 제거', async () => {
    const a = await join();
    const b = await join();
    const room = serverRoom(a);
    await a.leave();
    await sleep(100);
    expect(room.state.players.size).toBe(1);
    expect(room.state.players.has(b.sessionId)).toBe(true);
  });

  test('같은 playerId가 새로 들어오면 이전 연결을 끊고 PlayerState는 1개', async () => {
    const old = await join({ playerId: 'dup-1' });
    const left = new Promise<number>((resolve) => old.onLeave((code) => resolve(code)));
    const fresh = await join({ playerId: 'dup-1' });
    expect(fresh.roomId).toBe(old.roomId);
    expect(await left).toBe(ROOM_CLOSE_REPLACED);
    await sleep(100);
    const room = serverRoom(fresh);
    expect([...room.state.players.keys()]).toEqual([fresh.sessionId]);
  });

  test('끊긴 채 유예 중인 같은 playerId가 새로 들어오면 옛 자리는 정리되고 재접속은 실패', async () => {
    const old = await join({ playerId: 'dup-2' });
    old.reconnection.enabled = false;
    const token = old.reconnectionToken;
    await old.leave(false);
    await sleep(100);
    const fresh = await join({ playerId: 'dup-2' });
    await sleep(100);
    const room = serverRoom(fresh);
    expect([...room.state.players.keys()]).toEqual([fresh.sessionId]);
    await expect(colyseus.sdk.reconnect(token)).rejects.toThrow();
    expect(room.state.players.size).toBe(1);
  });

  test('같은 playerId가 다른 방에 들어오면 이전 방에서 빠진다', async () => {
    const code = createVillage(db, 'owner', Date.now(), Math.random);
    const other = await join();
    const old = await join({ playerId: 'dup-3' });
    const oldRoom = serverRoom(old);
    const left = new Promise<number>((resolve) => old.onLeave((c) => resolve(c)));
    const fresh = await join({ playerId: 'dup-3', kind: 'friend', code });
    expect(fresh.roomId).not.toBe(old.roomId);
    expect(await left).toBe(ROOM_CLOSE_REPLACED);
    await sleep(100);
    expect([...oldRoom.state.players.keys()]).toEqual([other.sessionId]);
  });
});

describe('마이룸', () => {
  const plant: PlacedFurniture = { id: 'furn_plant', x: 2, z: 2, rot: 0 };
  const tv: PlacedFurniture = { id: 'furn_tv', x: 8, z: 1, rot: 0 };

  function settledVillage(ownerId: string): string {
    const code = createVillage(db, ownerId, Date.now(), Math.random);
    claimHouse(db, code, ownerId, 0, 1);
    return code;
  }
  /** 화분은 가졌고 텔레비전은 가지지 않은 채 둘 다 놓았다고 저장한 주인 */
  function saveOwner(playerId: string, nickname = '집주인') {
    putPlayerProgress(db, {
      ...createProgress(playerId, nickname, 'female', 1000),
      ownedItems: ['furn_plant'],
      homeLayout: [plant, tv],
    });
  }
  const enter = (code: string, playerId: string, patch: Record<string, unknown> = {}) =>
    join({ kind: 'friend', map: 'myroom', code, playerId, ...patch });

  test('주인과 이웃이 한 방: 저장된 배치·이름·주인 표시, 원본 playerId는 새지 않는다', async () => {
    const code = settledVillage('home-owner-1');
    saveOwner('home-owner-1');
    const home = homeIdOf('home-owner-1');
    const guest = await enter(code, 'home-guest-1', { home });
    const room = serverRoom(guest);
    expect(room.state).toMatchObject({
      channelLabel: '집주인네 집',
      homeOwnerName: '집주인',
      homeOwner: '',
      catHere: false,
      code: '',
      homeId: home,
    });
    expect(JSON.parse(room.state.homeLayout)).toEqual([plant]);
    expect(room.catTicking).toBe(false);

    const owner = await enter(code, 'home-owner-1', { nickname: '새이름' });
    expect(owner.roomId).toBe(guest.roomId);
    expect(room.state.homeOwner).toBe(owner.sessionId);
    expect(room.state.channelLabel).toBe('새이름네 집');
    expect(JSON.stringify(room.state.toJSON())).not.toContain('home-owner-1');

    const got = received<{ text: string }>(guest, 'chat');
    owner.send('chat', { text: '어서 와' });
    await sleep(150);
    expect(got).toEqual([{ from: owner.sessionId, text: '어서 와' }]);

    owner.reconnection.enabled = false;
    const token = owner.reconnectionToken;
    await owner.leave(false);
    await sleep(100);
    expect(room.state.homeOwner).toBe('');
    const back = await colyseus.sdk.reconnect(token);
    await sleep(100);
    expect(room.state.homeOwner).toBe(back.sessionId);
    await back.leave();
    await sleep(100);
    expect(room.state.homeOwner).toBe('');
    expect((await enter(code, 'home-owner-1')).roomId).toBe(guest.roomId);
  });

  test('다른 마을에서 온 이웃도 같은 방이고, 각자 자기 마을의 주민으로 남는다', async () => {
    const codeA = settledVillage('home-owner-2');
    const codeB = settledVillage('someone');
    addVillageMember(db, codeB, 'home-owner-2', 1);
    claimHouse(db, codeB, 'home-owner-2', 1, 1);
    claimHouse(db, codeA, 'home-c', 1, 1);
    const home = homeIdOf('home-owner-2');
    const a = await enter(codeA, 'home-a', { home });
    const b = await enter(codeB, 'home-b', { home });
    const owner = await enter(codeB, 'home-owner-2');
    expect(new Set([a.roomId, b.roomId, owner.roomId]).size).toBe(1);
    expect(villageCodesOf(db, 'home-a')).toEqual([codeA]);
    expect(villageCodesOf(db, 'home-b')).toEqual([codeB]);
    // 같은 마을이라도 자기 집은 다른 방
    expect((await enter(codeA, 'home-c')).roomId).not.toBe(a.roomId);
  });

  test('공개 채널·자리가 없는 사람의 집은 거절, 정원이 차면 새 방을 만들지 않는다', async () => {
    const at = { kind: 'friend', map: 'myroom' } as const;
    expect(await joinError({ map: 'myroom' })).toBe('BAD_OPTIONS');
    const code = settledVillage('home-owner-3');
    expect(await joinError({ ...at, code, home: homeIdOf('stranger') })).toBe('NO_HOME');
    const home = homeIdOf('home-owner-3');
    const guests: Client[] = [];
    for (let i = 0; i < 7; i++) guests.push(await enter(code, `home-full-${i}`, { home }));
    expect(await joinError({ ...at, code, home })).toBe('VILLAGE_FULL');
    // 재접속을 기다리는 손님의 자리도 센다
    guests[0]!.reconnection.enabled = false;
    await guests[0]!.leave(false);
    await sleep(100);
    expect(await joinError({ ...at, code, home })).toBe('VILLAGE_FULL');
    // 그 손님 본인은 새 연결로 바로 돌아온다
    guests[0] = await enter(code, 'home-full-0', { home });
    expect(await joinError({ ...at, code, home })).toBe('VILLAGE_FULL');

    const { roomId } = guests[0];
    const owner = await enter(code, 'home-owner-3');
    expect(owner.roomId).toBe(roomId);
    expect(await joinError({ ...at, code, home })).toBe('VILLAGE_FULL');
    // 주인이 자리만 예약하고 연결에 실패해도, 다른 연결이나 끊긴 자리가 남아 있어도 바로 다시 들어온다
    // 쓰지 않은 예약이 남아 있으면 정리(cleanup)가 기본 15초를 기다린다
    serverRoom(owner).seatReservationTimeout = 2;
    for (let i = 0; i < 6; i++) {
      const context = { headers: new Headers() } as unknown as AuthContext;
      const reserved = await matchMaker.joinOrCreate(
        VILLAGE_ROOM,
        options({ ...at, code, playerId: 'home-owner-3' }),
        context,
      );
      expect(reserved.roomId).toBe(roomId);
    }
    const again = await enter(code, 'home-owner-3');
    expect(again.roomId).toBe(roomId);
    again.reconnection.enabled = false;
    await again.leave(false);
    await sleep(100);
    const back = await enter(code, 'home-owner-3');
    expect(back.roomId).toBe(roomId);
    expect(serverRoom(back).state.homeOwner).toBe(back.sessionId);
    expect(serverRoom(back).members.size).toBe(8);
    expect(await joinError({ ...at, code, home })).toBe('VILLAGE_FULL');
  });

  test('배치는 주인만 바꾸고, 규칙에 어긋난 가구는 빠지며, 갇힌 주민은 문 앞으로 옮긴다', async () => {
    const code = settledVillage('home-owner-4');
    const owner = await enter(code, 'home-owner-4');
    const guest = await enter(code, 'home-guest-4', { home: homeIdOf('home-owner-4') });
    const room = serverRoom(owner);
    const moved = received<Vec2>(guest, 'position');
    const ownerMoved = received<Vec2>(owner, 'position');
    guest.send('homeLayout', { layout: [plant], style: DEFAULT_HOME_STYLE });
    await room.waitForMessage('homeLayout');
    expect(room.state.homeLayout).toBe('[]');

    const g = room.state.players.get(guest.sessionId)!;
    const o = room.state.players.get(owner.sessionId)!;
    Object.assign(o, { x: 6, z: 5 });
    // 북서쪽 구석이 두 가구로 막힌다: 칸은 비었지만 나갈 길이 없다
    Object.assign(g, { x: 1.5, z: 1.5 });
    const desk = { id: 'furn_desk', x: 1, z: 2, rot: 0 };
    const lamp = { id: 'furn_lamp', x: 2, z: 1, rot: 0 };
    owner.send('homeLayout', {
      layout: [desk, lamp, { ...plant, x: 5, z: 8 }],
      style: DEFAULT_HOME_STYLE,
    });
    await room.waitForMessage('homeLayout');
    expect(JSON.parse(room.state.homeLayout)).toEqual([desk, lamp]);
    expect({ x: g.x, z: g.z }).toEqual(HOME_DOOR);
    await sleep(100);
    expect(moved).toEqual([{ ...HOME_DOOR, ry: 0 }]);
    expect(ownerMoved).toEqual([]);

    // 가구가 놓인 칸으로는 걸어 들어갈 수 없다
    Object.assign(o, { x: 1.5, z: 3.5 });
    await sleep(300);
    owner.send('move', { x: 1.5, z: 2.8, ry: 0 });
    await room.waitForMessage('move');
    expect(o.z).toBe(3.5);
  });

  test('벽지·바닥·액자: 저장된 것은 가진 것만, 주인이 보낸 것은 아는 것만', async () => {
    const code = settledVillage('home-owner-6');
    putPlayerProgress(db, {
      ...createProgress('home-owner-6', '집주인', 'female', 1000),
      ownedItems: ['wall_mint'],
      homeStyle: { wall: 'wall_mint', floor: 'floor_dark', frame: 'frame_seungjil' },
    });
    const guest = await enter(code, 'home-guest-6', { home: homeIdOf('home-owner-6') });
    const room = serverRoom(guest);
    expect(room.state).toMatchObject({
      homeWall: 'wall_mint',
      homeFloor: 'floor_wood',
      homeFrame: 'frame_none',
    });
    const owner = await enter(code, 'home-owner-6');
    owner.send('homeLayout', {
      layout: [],
      style: { wall: 'floor_dark', floor: 'floor_grass', frame: 'frame_seungjil' },
    });
    await room.waitForMessage('homeLayout');
    expect(room.state).toMatchObject({
      homeWall: 'wall_pink',
      homeFloor: 'floor_grass',
      homeFrame: 'frame_seungjil',
    });
  });

  test('앉기: 한 자리에 한 명, 손이 닿아야 하고, 움직이거나 가구가 바뀌거나 끊기면 일어난다', async () => {
    const code = settledVillage('home-owner-7');
    const owner = await enter(code, 'home-owner-7');
    const guest = await enter(code, 'home-guest-7', { home: homeIdOf('home-owner-7') });
    const room = serverRoom(owner);
    let now = Date.now();
    room.now = () => now;
    const o = room.state.players.get(owner.sessionId)!;
    const g = room.state.players.get(guest.sessionId)!;
    const sofa = { id: 'furn_sofa', x: 4, z: 2, rot: 0 };
    const send = async (c: Client, type: string, message: unknown) => {
      now += 1000;
      c.send(type, message);
      await room.waitForMessage(type);
    };
    const layout = (...items: object[]) =>
      send(owner, 'homeLayout', { layout: items, style: DEFAULT_HOME_STYLE });
    const sit = (c: Client, seat: string | null) => send(c, 'seat', { seat });
    await layout(sofa);
    Object.assign(o, { x: 5.5, z: 3.5 });
    Object.assign(g, { x: 5.5, z: 3.8 });

    await sit(owner, 'furn_sofa:9');
    await sit(owner, 'furn_bed:0');
    expect(o.seat).toBe('');
    await sit(owner, 'furn_sofa:0');
    expect(o).toMatchObject({ seat: 'furn_sofa:0', x: 5.5, z: 3.5 });
    await sit(guest, 'furn_sofa:0');
    expect(g.seat).toBe('');
    await sit(guest, 'furn_sofa:1');
    expect(g.seat).toBe('furn_sofa:1');
    await sit(owner, null);
    await sit(guest, 'furn_sofa:0');
    expect([o.seat, g.seat]).toEqual(['', 'furn_sofa:0']);

    await send(guest, 'move', { x: 5.6, z: 3.8, ry: 0 });
    expect(g.seat).toBe('');
    Object.assign(g, { x: 5.5, z: 7 });
    await sit(guest, 'furn_sofa:0');
    expect(g.seat).toBe('');

    // 다른 가구만 바뀌면 그대로, 앉은 가구를 옮기면 일어난다
    await sit(owner, 'furn_sofa:0');
    await layout(sofa, plant);
    expect(o.seat).toBe('furn_sofa:0');
    await layout({ ...sofa, x: 5 });
    expect(o.seat).toBe('');

    Object.assign(g, { x: 5.5, z: 3.8 });
    await sit(guest, 'furn_sofa:0');
    expect(g.seat).toBe('furn_sofa:0');
    guest.reconnection.enabled = false;
    await guest.leave(false);
    await sleep(100);
    expect(g.seat).toBe('');
  });

  test('앉은 사람이 서 있던 곳에 가구를 놓아도 앉아 있고, 일어나면 자리 곁의 빈 칸에서 걷는다', async () => {
    const code = settledVillage('home-owner-9');
    const owner = await enter(code, 'home-owner-9');
    const guest = await enter(code, 'home-guest-9', { home: homeIdOf('home-owner-9') });
    const room = serverRoom(owner);
    let now = Date.now();
    room.now = () => now;
    const g = room.state.players.get(guest.sessionId)!;
    const positions: unknown[] = [];
    guest.onMessage('position', (p) => positions.push(p));
    const send = async (c: Client, type: string, message: unknown) => {
      now += 1000;
      c.send(type, message);
      await room.waitForMessage(type);
    };
    const layout = (...items: object[]) =>
      send(owner, 'homeLayout', { layout: items, style: DEFAULT_HOME_STYLE });
    const sofa = { id: 'furn_sofa', x: 7, z: 1, rot: 0 };
    const table = { id: 'furn_low_table', x: 8, z: 2, rot: 0 };
    await layout(sofa);
    Object.assign(g, { x: 8.5, z: 2.6 });
    await send(guest, 'seat', { seat: 'furn_sofa:1' });
    await layout(sofa, table);
    await sleep(50);
    expect(g).toMatchObject({ seat: 'furn_sofa:1', x: 7.5, z: 2.5 });
    expect(positions).toEqual([{ x: 7.5, z: 2.5, ry: g.ry }]);

    await send(guest, 'move', { x: 7.5, z: 2.8, ry: 0 });
    expect(g.seat).toBe('');
    expect(g.z).toBeCloseTo(2.8, 2);

    // 둘레가 모두 막히면 앉은 채로 두고, 일어날 때 문 앞에 선다
    await send(guest, 'seat', { seat: 'furn_sofa:0' });
    await layout(
      sofa,
      { id: 'furn_bed', x: 5, z: 1, rot: 0 },
      { ...table, x: 7 },
      { id: 'furn_desk', x: 9, z: 2, rot: 0 },
      { id: 'furn_plant', x: 10, z: 1, rot: 0 },
    );
    expect(g).toMatchObject({ seat: 'furn_sofa:0', ...HOME_DOOR });
  });

  test('불: 누구나 방 불과 놓인 스탠드·텔레비전만, 치우면 목록에서 빠진다', async () => {
    const code = settledVillage('home-owner-8');
    const owner = await enter(code, 'home-owner-8');
    const guest = await enter(code, 'home-guest-8', { home: homeIdOf('home-owner-8') });
    const room = serverRoom(owner);
    let now = Date.now();
    room.now = () => now;
    const send = async (c: Client, type: string, message: unknown) => {
      now += 1000;
      c.send(type, message);
      await room.waitForMessage(type);
    };
    await send(owner, 'homeLayout', { layout: [tv, plant], style: DEFAULT_HOME_STYLE });
    for (const id of ['room', 'room', 'furn_tv', 'furn_plant', 'furn_lamp', 'x'])
      await send(guest, 'switchLight', { id, on: false });
    expect([...room.state.lightsOff]).toEqual(['room', 'furn_tv']);
    await send(owner, 'homeLayout', { layout: [plant], style: DEFAULT_HOME_STYLE });
    expect([...room.state.lightsOff]).toEqual(['room']);
    await send(owner, 'switchLight', { id: 'room', on: true });
    expect([...room.state.lightsOff]).toEqual([]);
  });
});
