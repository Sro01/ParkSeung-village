import { defineServer } from '@colyseus/core';
import type { Room as ClientRoom } from '@colyseus/sdk';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import {
  CHASE_SPEED_FACTOR,
  DEFAULT_OUTFIT,
  isWalkable,
  MAPS,
  PLAYER_WALK_SPEED,
  ROOM_CLOSE_REPLACED,
  VILLAGE_ROOM,
  type JoinOptions,
  type Vec2,
} from '@psv/shared';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { getDb, type Db } from '../db/database';
import { createVillage, saveVillageProgress, villageCodesOf } from '../db/villages';
import { CODE_GUESS_RULES, KeyedLimiter, PEER_ADDRESS_HEADER } from '../rateLimit';
import type { RoomState } from './state';
import { defineVillageRoom, type VillageRoom } from './VillageRoom';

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
    // 공개 채널 101동은 실제로 반전된 마을을 본 적이 있어야 들어간다(Task 11)
    const revealed = createVillage(db, 'owner', Date.now(), Math.random);
    saveVillageProgress(db, revealed, { plays: 10, revealedAt: Date.now() });
    const a = await join({ map: 'parkseung' });
    const b = await join({ map: 'dong101', revealSeen: [revealed] });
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
    expect(me.x).toBeCloseTo(start.x + 0.8, 3);
    expect(me.ry).toBeCloseTo(1.5, 3);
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
