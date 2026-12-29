import { defineServer } from '@colyseus/core';
import type { Room as ClientRoom } from '@colyseus/sdk';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import { CLONE_STILL, cloneTicks, isPortalArrival, type CloneMotion } from '@psv/game-core';
import {
  CLONE_MAPS,
  CLONE_ROOM,
  CLONE_TUNING,
  DEFAULT_OUTFIT,
  MAPS,
  ROOM_CLOSE_REPLACED,
  VILLAGE_ROOM,
  type CloneInput,
  type CloneMapId,
  type CloneServerMessages,
  type Vec2,
} from '@psv/shared';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { winsOf } from '../db/cloneMatches';
import { getDb, type Db } from '../db/database';
import { createVillage, getVillage } from '../db/villages';
import { defineCloneRoom, notifyClonePlayerMerged, type CloneRoom } from './CloneRoom';
import type { CloneState } from './cloneState';
import { defineVillageRoom, type VillageRoom } from './VillageRoom';

const { match: rules, bugeo, vanish, punch, clones, room: seats, move, tickMs } = CLONE_TUNING;
const MAP: CloneMapId = 'clonePlaza';
const { bowls } = CLONE_MAPS[MAP];
/** 그릇 곁. 두 마리가 냥펀치가 닿게 나란히 선다 */
const HERE = bowls[0];
const BESIDE = { x: HERE.x + 0.8, z: HERE.z };
const EAST = Math.PI / 2;
/** @colyseus/schema가 객체마다 붙이는 번호의 자리 */
const REF_ID = Symbol.for('$refId');

let db: Db;
let colyseus: ColyseusTestServer;

beforeAll(async () => {
  db = getDb(':memory:');
  colyseus = await boot(
    defineServer({
      rooms: { [CLONE_ROOM]: defineCloneRoom(db), [VILLAGE_ROOM]: defineVillageRoom(db) },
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
/** 보낸 것이 서버에 닿거나, 서버가 보낸 것이 클라이언트에 닿기까지 */
const settle = () => sleep(40);

type Client = ClientRoom<unknown, CloneState>;
type Heard = {
  [K in keyof CloneServerMessages]: [K, CloneServerMessages[K]];
}[keyof CloneServerMessages];

interface Seat {
  client: Client;
  playerId: string;
  /** 받은 메시지 전부, 온 순서대로 */
  heard: Heard[];
}

function listen(client: Client, playerId: string): Seat {
  client.reconnection.enabled = false;
  const heard: Heard[] = [];
  client.onMessage('*', (type, message) => heard.push([type, message] as Heard));
  return { client, playerId, heard };
}
const of = <K extends keyof CloneServerMessages>(seat: Seat, type: K) =>
  seat.heard.filter((h) => h[0] === type).map((h) => h[1] as CloneServerMessages[K]);
const lastOf = <K extends keyof CloneServerMessages>(seat: Seat, type: K) => of(seat, type).at(-1);

let count = 0;
const options = (code: string, patch: object = {}) => ({
  code,
  playerId: `clone-secret-${++count}`,
  nickname: `주민${count}`,
  gender: 'female',
  outfit: { ...DEFAULT_OUTFIT },
  ...patch,
});
const newVillage = () => createVillage(db, 'owner', Date.now(), Math.random);

async function sit(code: string, patch: object = {}): Promise<Seat> {
  const o = options(code, patch);
  const seat = listen(
    (await colyseus.sdk.joinOrCreate(CLONE_ROOM, o)) as unknown as Client,
    o.playerId,
  );
  await seat.client.waitForInitialState();
  roomOf(seat).autoTick = false;
  return seat;
}
async function joinError(code: string, patch: object = {}): Promise<string> {
  try {
    await colyseus.sdk.joinOrCreate(CLONE_ROOM, options(code, patch));
  } catch (e) {
    return (e as Error).message;
  }
  return 'joined';
}
const roomOf = (seat: Seat) => colyseus.getRoomById(seat.client.roomId) as unknown as CloneRoom;

const portOf = () => (colyseus.sdk as unknown as { settings: { port: number } }).settings.port;

/** 소켓만 붙었다가 입장 확인을 보내기 전에 끊긴다 */
function halfConnect(roomId: string, query: string): Promise<void> {
  const ws = new WebSocket(`ws://127.0.0.1:${portOf()}/x/${roomId}?${query}`);
  return new Promise((resolve, reject) => {
    ws.onmessage = () => ws.close();
    ws.onclose = () => resolve();
    ws.onerror = () => reject(new Error('붙지 못했다'));
  });
}

/** 다시 붙다가 입장 확인을 보내기 전에 또 끊긴다 */
function halfReconnect(client: Client): Promise<void> {
  const token = client.reconnectionToken.split(':')[1];
  return halfConnect(client.roomId, `sessionId=${client.sessionId}&reconnectionToken=${token}`);
}

/** 다시 붙은 자리. 끊기 전과 같은 사람이다 */
async function drop(seat: Seat): Promise<() => Promise<Seat>> {
  const token = seat.client.reconnectionToken;
  await seat.client.leave(false);
  await settle();
  return async () => {
    const back = listen((await colyseus.sdk.reconnect(token)) as unknown as Client, seat.playerId);
    await back.client.waitForInitialState();
    await sleep(tickMs + 40);
    return back;
  };
}

async function start(...players: Seat[]): Promise<CloneRoom> {
  const room = roomOf(players[0]!);
  players[0]!.client.send('pickMap', { map: MAP });
  for (const p of players) p.client.send('ready', { on: true });
  await vi.waitFor(() => expect(room.state.phase).toBe('playing'));
  return room;
}
/** 틱을 직접 돌리고, 그 결과가 클라이언트에 닿기를 기다린다 */
async function go(room: CloneRoom, ticks: number): Promise<void> {
  for (let i = 0; i < ticks; i++) room.tick();
  await settle();
}

type Body = CloneMotion & { id: string };
/** 테스트에서만 자리를 옮기려고 몸을 꺼낸다 */
const bodies = (room: CloneRoom) => room.match!.cats as unknown as Body[];
const catOf = (room: CloneRoom, { client }: Seat) =>
  room.match!.players.find((p) => p.key === client.sessionId)!.cat;
const place = (room: CloneRoom, seat: Seat, at: Vec2, ry = EAST) =>
  Object.assign(
    bodies(room).find((c) => c.id === catOf(room, seat))!,
    at,
    { ry },
  );
const clonesOf = (room: CloneRoom) =>
  bodies(room).filter((c) => !room.match!.players.some((p) => p.cat === c.id));

/** 세기를 끝내고 분신을 keep마리만 남긴 판 */
async function playing(keep: number, ...players: Seat[]): Promise<CloneRoom> {
  const room = await start(...players);
  await go(room, cloneTicks(rules.countdownMs) - 1);
  for (const c of clonesOf(room).slice(keep)) Object.assign(c, { action: 'fade', left: 1 });
  await go(room, 1);
  expect(clonesOf(room)).toHaveLength(keep);
  return room;
}
let seq = 0;
async function press(seat: Seat, input: Partial<CloneInput>): Promise<void> {
  seat.client.send('input', { ...CLONE_STILL, ...input, seq: ++seq });
  await settle();
}
async function hit(room: CloneRoom, attacker: Seat, victim: Seat): Promise<void> {
  place(room, attacker, HERE);
  place(room, victim, BESIDE);
  await press(attacker, { act: 'punch' });
  await go(room, 1);
}
const roles = (room: CloneRoom) => [...room.state.members.values()].map((m) => m.role);

describe('입장', () => {
  test('같은 마을은 코드를 다르게 적어도 한 방이고, 틀린 코드·이름·옷은 거절', async () => {
    const code = newVillage();
    const [a, b] = await Promise.all([
      sit(code),
      sit(`${code.slice(0, 3).toLowerCase()}-${code.slice(3)}`, { nickname: '  고양이집사 ' }),
    ]);
    expect(a.client.roomId).toBe(b.client.roomId);
    expect(roomOf(a).state.members.get(b.client.sessionId)?.nickname).toBe('고양이집사');
    expect(await joinError('ZZZZZZ')).toBe('NO_VILLAGE');
    expect(await joinError(code, { nickname: '박씅질' })).toBe('BAD_OPTIONS');
    expect(await joinError(code, { outfit: { ...DEFAULT_OUTFIT, top: 'x' } })).toBe('BAD_OPTIONS');
    const other = options(newVillage());
    await expect(colyseus.sdk.joinById(a.client.roomId, other)).rejects.toThrow('BAD_OPTIONS');
  });

  test('정원이 차면 두 번째 방을 만들지 않고 거절한다(동시에 와도)', async () => {
    const code = newVillage();
    const all = await Promise.allSettled(
      Array.from({ length: seats.capacity + 3 }, () => sit(code)),
    );
    const inside = all.flatMap((r) => (r.status === 'fulfilled' ? [r.value.client.roomId] : []));
    expect(inside).toHaveLength(seats.capacity);
    expect(new Set(inside).size).toBe(1);
    expect(await joinError(code)).toBe('VILLAGE_FULL');
  });

  test('없는 코드를 너무 자주 넣으면 막는다', async () => {
    const playerId = 'clone-guesser';
    for (let i = 0; i < 10; i++) expect(await joinError('ZZZZZZ', { playerId })).toBe('NO_VILLAGE');
    expect(await joinError(newVillage(), { playerId })).toBe('RATE_LIMITED');
  });

  test('한 사람은 한 방에만: 게임 → 마을 → 게임', async () => {
    const code = newVillage();
    const game = await sit(code, { playerId: 'one-room' });
    const closed = new Promise<number>((resolve) => game.client.onLeave(resolve));
    const village = (await colyseus.sdk.joinOrCreate(VILLAGE_ROOM, {
      ...options(code, { playerId: 'one-room' }),
      ...{ kind: 'friend', map: 'parkseung', level: 1, fromClone: true },
    })) as unknown as Client;
    expect(await closed).toBe(ROOM_CLOSE_REPLACED);
    const villageRoom = colyseus.getRoomById(village.roomId) as unknown as VillageRoom;
    // 게임에서 돌아오면 아치 앞에 등지고 선다
    const me = villageRoom.state.players.get(village.sessionId)!;
    const { cloneGate } = MAPS.parkseung;
    expect(Math.hypot(me.x - cloneGate!.at.x, me.z - cloneGate!.at.z)).toBeLessThan(2.5);
    expect(isPortalArrival(MAPS.parkseung, me)).toBe(true);

    const left = new Promise<number>((resolve) => village.onLeave(resolve));
    await sit(code, { playerId: 'one-room' });
    expect(await left).toBe(ROOM_CLOSE_REPLACED);
    expect(villageRoom.state.players.size).toBe(0);
  });
});

describe('대기실', () => {
  test('모두 준비해야 시작하고, 판이 없으면 틱이 없다', async () => {
    const code = newVillage();
    const a = await sit(code);
    const room = roomOf(a);
    a.client.send('ready', { on: true });
    await sleep(150);
    expect(room.state.phase).toBe('lobby');
    const b = await sit(code);
    const c = await sit(code);
    b.client.send('ready', { on: true });
    await sleep(150);
    expect(room.state.phase).toBe('lobby');
    expect(room.ticking).toBe(false);
    // 준비하지 않은 사람이 나가면 남은 사람끼리 시작한다
    await c.client.leave();
    await vi.waitFor(() => expect(room.state.phase).toBe('playing'));
    expect(room.ticking).toBe(true);
    expect(room.state.cats.size).toBe(2 + clones.count);
    expect([...room.state.members.values()].every((m) => !m.ready)).toBe(true);
  });

  test('준비한 사람이 새로고침하거나 끊기면 준비가 풀리고, 그사이 시작하지 않는다', async () => {
    const code = newVillage();
    const [a, b, c] = [await sit(code), await sit(code), await sit(code)];
    const room = roomOf(a);
    a.client.send('ready', { on: true });
    b.client.send('ready', { on: true });
    await sleep(100);
    await sit(code, { playerId: c.playerId });
    await drop(b);
    await sleep(100);
    expect(room.state.phase).toBe('lobby');
    expect([...room.state.members.values()].map((m) => m.ready)).toEqual([true, false, false]);
  });

  test('아홉 명이면 먼저 준비한 여덟 명이 하고 나머지는 구경한다', async () => {
    const code = newVillage();
    const all: Seat[] = [];
    for (let i = 0; i <= seats.maxPlayers; i++) all.push(await sit(code));
    const room = await start(...all);
    expect(roles(room).filter((r) => r === 'playing')).toHaveLength(seats.maxPlayers);
    await go(room, 1);
    expect(all.filter((s) => of(s, 'self').length > 0)).toHaveLength(seats.maxPlayers);
  });

  test('틀린 메시지와 모르는 메시지는 조용히 버린다', async () => {
    const a = await sit(newVillage());
    const room = roomOf(a);
    const before = JSON.stringify(room.state.toJSON());
    for (const bad of [undefined, 7, 'x', { on: 'yes' }, { map: 'parkseung' }, { map: 1 }])
      for (const type of ['ready', 'pickMap', 'input', 'nope']) a.client.send(type, bad);
    await sleep(100);
    expect(JSON.stringify(room.state.toJSON())).toBe(before);
    expect(a.client.connection.isOpen).toBe(true);
  });
});

describe('판', () => {
  test('사람을 때리면 탈락하고 마지막 사람이 이긴다: 승수·발전도·코인', async () => {
    const code = newVillage();
    const [a, b] = [await sit(code), await sit(code)];
    const room = await playing(3, a, b);
    const { matchId } = room.state;
    const cat = catOf(room, b);
    await hit(room, a, b);

    expect(room.state.phase).toBe('result');
    expect(room.state.cats.get(cat)?.action).toBe('reveal');
    const reveal = { cat, member: b.client.sessionId, nickname: expect.any(String) as string };
    expect(of(a, 'reveal')).toEqual([
      { ...reveal, gender: 'female', outfit: { ...DEFAULT_OUTFIT } },
    ]);
    expect(lastOf(b, 'self')).toEqual({ matchId, cat, eaten: [], out: true });
    expect(lastOf(a, 'result')).toMatchObject({
      ...{ matchId, way: 'last', winner: a.client.sessionId, coin: rules.winnerCoin },
      players: [
        { member: a.client.sessionId, wins: 1 },
        { member: b.client.sessionId, wins: 0 },
      ],
    });
    expect(lastOf(b, 'result')?.coin).toBe(0);
    expect(room.state.members.get(a.client.sessionId)?.wins).toBe(1);
    expect(winsOf(db, a.playerId)).toBe(1);
    expect(getVillage(db, code)?.plays).toBe(1);

    // 마지막 연출까지만 돌고 멈춘다. 멈춘 판은 더 돌리지 못한다
    for (let i = 0; room.ticking && i < 1000; i++) room.tick();
    expect(room.ticking).toBe(false);
    expect(room.state.cats.has(cat)).toBe(false);
    const { tick } = room.state;
    room.tick();
    expect(room.state.tick).toBe(tick);
    expect(tick).toBeLessThan(cloneTicks(vanish.residentMs) + 5);

    // 한 판 더: 대기실로 갔다가 다시 이기면 승수가 쌓인다
    b.client.send('again');
    await sleep(100);
    expect(room.state.phase).toBe('lobby');
    expect(room.state.cats.size).toBe(0);
    expect(roles(room)).toEqual(['waiting', 'waiting']);
    await playing(0, a, b);
    expect(room.state.matchId).not.toBe(matchId);
    await hit(room, a, b);
    expect(lastOf(a, 'result')?.players[0]?.wins).toBe(2);
    expect(winsOf(db, a.playerId)).toBe(2);
    expect(getVillage(db, code)?.plays).toBe(2);
  });

  test('분신을 때리면 그 분신은 꺼지고 때린 사람은 굳는다', async () => {
    const code = newVillage();
    const [a, b] = [await sit(code), await sit(code)];
    const room = await playing(1, a, b);
    const clone = clonesOf(room)[0]!;
    place(room, a, HERE);
    place(room, b, bowls[3]);
    Object.assign(clone, BESIDE);
    await press(a, { act: 'punch' });
    await go(room, 1);
    expect(a.client.state.cats.get(clone.id)?.action).toBe('hiss');
    expect(a.client.state.cats.get(catOf(room, a))?.action).toBe('punch');
    await go(room, cloneTicks(punch.swingMs));
    expect(b.client.state.cats.get(catOf(room, a))?.action).toBe('stun');
    await go(room, cloneTicks(vanish.cloneMs));
    expect(b.client.state.cats.has(clone.id)).toBe(false);
    expect(room.state.phase).toBe('playing');
    expect(of(b, 'reveal')).toEqual([]);
  });

  test('북어 네 개를 다 먹으면 이긴다. 먹은 것은 본인만 알고 알림은 늦게 온다', async () => {
    const code = newVillage();
    const [a, b] = [await sit(code), await sit(code)];
    const room = await playing(0, a, b);
    place(room, b, { x: 20, z: 3 });
    const eat = async (bowl: number) => {
      place(room, a, bowls[bowl]!);
      await press(a, { act: 'eat' });
      await go(room, cloneTicks(bugeo.eatMs) + 1);
    };
    await eat(0);
    expect(lastOf(a, 'self')?.eaten).toEqual([0]);
    expect(lastOf(b, 'self')?.eaten).toEqual([]);
    expect(of(b, 'bugeo')).toHaveLength(0);
    await go(room, cloneTicks(bugeo.noticeDelayMs[1]) + 1);
    // 그릇 번호 말고는 아무것도 싣지 않는다
    expect(of(b, 'bugeo')).toEqual([{ bowl: 0 }]);
    for (const bowl of [1, 2, 3]) await eat(bowl);
    expect(lastOf(b, 'result')).toMatchObject({ way: 'bugeo', winner: a.client.sessionId });
    expect(winsOf(db, a.playerId)).toBe(1);
  });

  test('30초마다 분신이 차례로 꺼지고, 다 꺼진 뒤 1분이 지나 북어 수가 같으면 무승부', async () => {
    const code = newVillage();
    const [a, b] = [await sit(code), await sit(code)];
    const room = await playing(2, a, b);
    place(room, a, { x: 20, z: 3 });
    place(room, b, { x: 20, z: 27 });
    const run = (ms: number) => go(room, cloneTicks(ms));
    await run(rules.dwindleEveryMs - 1000);
    expect(clonesOf(room)).toHaveLength(2);
    // 시간을 틱으로 바꾸며 반올림한 만큼 넉넉히
    await run(1000 + vanish.cloneMs + 3 * tickMs);
    expect(clonesOf(room)).toHaveLength(1);
    await run(rules.dwindleEveryMs);
    expect(clonesOf(room)).toHaveLength(0);
    expect(room.state.phase).toBe('playing');
    await run(rules.lastCallMs + 3 * tickMs);
    expect(lastOf(a, 'result')).toMatchObject({ way: 'draw', winner: null, coin: 0 });
    expect(winsOf(db, a.playerId) + winsOf(db, b.playerId)).toBe(0);
    expect(getVillage(db, code)?.plays).toBe(1);
  });

  test('DB가 틀어져도 결과는 간다', async () => {
    const code = newVillage();
    const [a, b] = [await sit(code), await sit(code)];
    const room = await playing(0, a, b);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = vi.spyOn(db, 'transaction').mockImplementation(() => {
      throw new Error('디스크 오류');
    });
    await hit(room, a, b);
    broken.mockRestore();
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
    expect(lastOf(b, 'result')).toMatchObject({ way: 'last', winner: a.client.sessionId });
    expect(winsOf(db, a.playerId)).toBe(0);
  });

  test('타이머가 스스로 틱을 돌린다', async () => {
    const code = newVillage();
    const [a, b] = [await sit(code), await sit(code)];
    const room = await start(a, b);
    room.autoTick = true;
    const from = room.state.tick;
    await sleep(tickMs * 15);
    const ran = room.state.tick - from;
    expect(ran).toBeGreaterThanOrEqual(12);
    expect(ran).toBeLessThanOrEqual(16);
  });
});

describe('나가기와 끊김', () => {
  test('스스로 나가면 다음 틱에 주민이 드러나고 명단에서 빠진다', async () => {
    const code = newVillage();
    const [a, b, c] = [await sit(code), await sit(code), await sit(code)];
    const room = await playing(2, a, b, c);
    const cat = catOf(room, c);
    await c.client.leave();
    await settle();
    expect(roles(room)).toEqual(['playing', 'playing', 'playing']);
    await go(room, 1);
    expect(lastOf(a, 'reveal')).toMatchObject({ cat, member: c.client.sessionId });
    expect(a.client.state.cats.get(cat)?.action).toBe('reveal');
    expect(room.state.members.size).toBe(2);
    expect(room.state.phase).toBe('playing');
    // 나간 사람도 결과에는 남는다
    await hit(room, a, b);
    expect(lastOf(a, 'result')?.players).toHaveLength(3);
  });

  test('끊기면 멈추기만 하고, 돌아오면 이어서 한다', async () => {
    const code = newVillage();
    const [a, b] = [await sit(code), await sit(code)];
    const room = await playing(0, a, b);
    place(room, a, { x: 20, z: 3 });
    place(room, b, { x: 20, z: 27 });
    await press(b, { x: 1 });
    await go(room, 3);
    const ack = lastOf(b, 'ack');
    expect(ack).toEqual({ seq, tick: room.state.tick - 2 });
    const members = JSON.stringify(a.client.state.members.toJSON());
    const reconnect = await drop(b);
    await go(room, 5);
    const { x, action } = a.client.state.cats.get(catOf(room, b))!;
    expect(action).toBe('idle');
    await go(room, 5);
    expect(a.client.state.cats.get(catOf(room, b))!.x).toBe(x);
    expect(JSON.stringify(a.client.state.members.toJSON())).toBe(members);

    const back = await reconnect();
    await go(room, 1);
    expect(back.heard).toEqual([
      ['self', { matchId: room.state.matchId, cat: catOf(room, b), eaten: [], out: false }],
      ['ack', ack],
    ]);
    // 새로고침한 뒤에는 번호를 처음부터 다시 센다
    back.client.send('input', { ...CLONE_STILL, x: 1, seq: 0 });
    await settle();
    await go(room, 1);
    expect(lastOf(back, 'ack')).toEqual({ seq: 0, tick: room.state.tick });
    expect(room.state.cats.get(catOf(room, b))?.action).toBe('walk');
    expect(JSON.stringify(a.client.state.members.toJSON())).toBe(members);
  });

  test('소식이 끊긴 채 걷던 사람은 멈추고, 되풀이 입력이 오면 계속, 새 입력이 오면 바로 다시 걷는다', async () => {
    const code = newVillage();
    const [a, b] = [await sit(code), await sit(code)];
    const room = await playing(0, a, b);
    // 시계를 세워 빈도 제한이 다시 차지 않아도 넉넉한지 본다
    const now = Date.now();
    room.now = () => now;
    // 가로로 트인 길
    place(room, a, { x: 2, z: 15 });
    const action = () => b.client.state.cats.get(catOf(room, a))?.action;
    const hold = cloneTicks(move.inputExpireMs);
    for (let i = 0; i < 6; i++) {
      place(room, a, { x: 2, z: 15 });
      await press(a, { x: 1 });
      expect(lastOf(a, 'ack')?.seq).toBe(i === 0 ? undefined : seq - 1);
      await go(room, cloneTicks(move.inputRepeatMs));
      expect(action()).toBe('walk');
    }
    await go(room, hold - cloneTicks(move.inputRepeatMs));
    expect(action()).toBe('walk');
    await go(room, 1);
    expect(action()).toBe('idle');
    expect(room.state.phase).toBe('playing');
    expect(a.client.connection.isOpen).toBe(true);

    await press(a, { x: -1 });
    await go(room, 1);
    expect(action()).toBe('walk');
    // 멈춰서 하는 동작은 소식이 없어도 이어진다
    await press(a, { act: 'loaf' });
    await go(room, hold * 2);
    expect(action()).toBe('loaf');
  });

  test('밀린 입력이 한꺼번에 와도 마지막 멈춤은 반영한다', async () => {
    const code = newVillage();
    const [a, b] = [await sit(code), await sit(code)];
    const room = await playing(0, a, b);
    place(room, a, { x: 2, z: 15 });
    const now = Date.now();
    room.now = () => now;
    for (let i = 0; i < 44; i++) a.client.send('input', { ...CLONE_STILL, x: 1, seq: ++seq });
    await press(a, {});
    await go(room, 1);
    expect(room.state.cats.get(catOf(room, a))?.action).toBe('idle');
    expect(lastOf(a, 'ack')?.seq).toBe(seq);
  });

  test('다시 붙다가 또 끊겨도 첫 끊김부터 센 유예가 끝날 때까지 자리를 지킨다', async () => {
    const code = newVillage();
    const [a, b, c] = [await sit(code), await sit(code), await sit(code)];
    const room = await playing(0, a, b, c);
    room.reconnectGraceSec = 0.8;
    const cat = catOf(room, b);
    const reconnect = await drop(b);
    for (let i = 0; i < 2; i++) await halfReconnect(b.client);
    await settle();
    await go(room, 1);
    expect(roles(room)).toEqual(['playing', 'playing', 'playing']);
    const back = await reconnect();
    await go(room, 1);
    expect(lastOf(back, 'self')?.cat).toBe(cat);

    // 완전히 돌아왔으니 유예를 새로 센다. 붙다 끊기기를 되풀이해도 늘어나지는 않는다
    const from = performance.now();
    await drop(back);
    while (performance.now() - from < 600) {
      await halfReconnect(back.client);
      await sleep(100);
    }
    await go(room, 1);
    expect(roles(room)).toEqual(['playing', 'playing', 'playing']);
    await sleep(900 - (performance.now() - from));
    await go(room, 1);
    expect(lastOf(a, 'reveal')?.cat).toBe(cat);
    expect(room.state.members.size).toBe(2);
  });

  test('처음 들어오다가 입장 확인 전에 끊기면 자리를 바로 비운다', async () => {
    const code = newVillage();
    const a = await sit(code);
    const res = await fetch(`http://127.0.0.1:${portOf()}/matchmake/joinOrCreate/${CLONE_ROOM}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(options(code)),
    });
    const { roomId, sessionId } = (await res.json()) as { roomId: string; sessionId: string };
    expect(roomId).toBe(a.client.roomId);
    await halfConnect(roomId, `sessionId=${sessionId}`);
    await settle();
    expect([...roomOf(a).members.keys()]).toEqual([a.client.sessionId]);
    expect(roomOf(a).state.members.size).toBe(1);
  });

  test('결과를 못 본 승자는 대기실이 된 뒤 새로 들어와도 받고, 본 뒤에는 다시 받지 않는다', async () => {
    const code = newVillage();
    const [a, b] = [await sit(code), await sit(code)];
    const room = roomOf(a);
    await playing(0, a, b);
    const watcher = await sit(code);
    await drop(a);
    await b.client.leave();
    await settle();
    await go(room, 1);
    watcher.client.send('again');
    await sleep(100);
    expect(room.state.phase).toBe('lobby');
    const again = await sit(code, { playerId: a.playerId });
    const other = await sit(code, { playerId: b.playerId });
    await sleep(tickMs + 40);
    expect(of(again, 'result')).toMatchObject([{ way: 'last', coin: rules.winnerCoin }]);
    expect(of(other, 'result')).toEqual([]);
    await again.client.leave();
    const third = await sit(code, { playerId: a.playerId });
    await sleep(tickMs + 40);
    expect(of(third, 'result')).toEqual([]);
  });

  test('주민이 드러나는 동안 다시 붙거나 새로 들어온 사람도 누구인지 받는다', async () => {
    const code = newVillage();
    const [a, b, c, d] = [await sit(code), await sit(code), await sit(code), await sit(code)];
    const room = await playing(0, a, b, c, d);
    const reconnect = await drop(b);
    await hit(room, c, a);
    const back = await reconnect();
    const late = await sit(code);
    await go(room, 1);
    for (const s of [back, late, d])
      expect(of(s, 'reveal')).toMatchObject([
        { cat: catOf(room, a), member: a.client.sessionId, gender: 'female' },
      ]);
    // 다 꺼진 뒤에 온 사람에게는 보내지 않는다
    await go(room, cloneTicks(vanish.residentMs));
    const after = await sit(code);
    await go(room, 1);
    expect(after.heard).toEqual([]);
  });

  test('유예가 지나면 탈락해 남은 사람이 이긴다', async () => {
    const code = newVillage();
    const [a, b] = [await sit(code), await sit(code)];
    const room = await playing(0, a, b);
    room.reconnectGraceSec = 0.2;
    await drop(b);
    await go(room, 1);
    expect(room.state.phase).toBe('playing');
    await sleep(300);
    await go(room, 1);
    expect(lastOf(a, 'reveal')?.member).toBe(b.client.sessionId);
    expect(lastOf(a, 'result')).toMatchObject({ way: 'last', winner: a.client.sessionId });
  });

  test('끝나는 순간 끊겨 있던 승자도 돌아오면 결과와 코인을 받는다(대기실로 넘어갔어도)', async () => {
    const code = newVillage();
    const [a, b, c] = [await sit(code), await sit(code), await sit(code)];
    const room = await playing(0, a, b, c);
    const [backA, backC] = [await drop(a), await drop(c)];
    await b.client.leave();
    await settle();
    room.match!.leave(c.client.sessionId);
    await go(room, 1);
    expect(room.state.phase).toBe('result');
    const c2 = await backC();
    await go(room, 1);
    expect(lastOf(c2, 'result')).toMatchObject({ winner: a.client.sessionId, coin: 0 });
    c2.client.send('again');
    await sleep(100);
    expect(room.state.phase).toBe('lobby');
    const a2 = await backA();
    expect(of(a2, 'result')).toMatchObject([{ way: 'last', coin: rules.winnerCoin }]);
    expect(winsOf(db, a.playerId)).toBe(1);
  });

  test('결과 단계에 들어온 사람도 결과를 받고, 모두 나가면 기록 없이 대기실로', async () => {
    const code = newVillage();
    const [a, b] = [await sit(code), await sit(code)];
    const room = await playing(0, a, b);
    await hit(room, a, b);
    const late = await sit(code);
    await sleep(tickMs + 40);
    expect(late.heard.map(([type]) => type)).not.toContain('self');
    // 판이 끝난 뒤의 틱은 손으로 돌린다
    await go(room, 1);
    expect(of(late, 'result')).toMatchObject([{ winner: a.client.sessionId, coin: 0 }]);

    a.client.send('again');
    await sleep(100);
    await late.client.leave();
    await playing(0, a, b);
    const watcher = await sit(code);
    await Promise.all([a.client.leave(), b.client.leave()]);
    await settle();
    await go(room, 1);
    expect(room.state.phase).toBe('lobby');
    expect(room.ticking).toBe(false);
    expect(room.state.members.size).toBe(1);
    expect(of(watcher, 'result')).toEqual([]);
    expect(getVillage(db, code)?.plays).toBe(1);
  });

  test('판 중에 이전 코드로 합쳐지면 새 ID로 이기고, 그 ID의 다른 자리는 정리된다', async () => {
    const code = newVillage();
    const [a, b, old] = [await sit(code), await sit(code), await sit(code)];
    const room = await playing(0, a, b, old);
    notifyClonePlayerMerged(a.playerId, old.playerId);
    await settle();
    await go(room, 1);
    expect(old.client.connection.isOpen).toBe(false);
    expect(room.state.members.size).toBe(2);
    await hit(room, a, b);
    expect([winsOf(db, a.playerId), winsOf(db, old.playerId)]).toEqual([0, 1]);
    expect(lastOf(a, 'result')?.coin).toBe(rules.winnerCoin);
  });
});

describe('정체 숨기기', () => {
  /** 소켓으로 들어오는 것을 그대로 센다 */
  function frames(seat: Seat): Uint8Array[] {
    const list: Uint8Array[] = [];
    const { events } = seat.client.connection;
    const pass = events.onmessage;
    events.onmessage = (e: MessageEvent) => {
      list.push(new Uint8Array(e.data as ArrayBuffer));
      pass?.(e);
    };
    return list;
  }

  test('구경꾼이 받은 상태에는 사람과 분신을 가를 칸·id·순서·refId가 없다', async () => {
    const code = newVillage();
    const [a, b, c] = [await sit(code), await sit(code), await sit(code)];
    const room = await start(a, b, c);
    const watcher = await sit(code);
    const list = frames(watcher);
    await go(room, cloneTicks(rules.countdownMs));
    await press(a, { x: 1 });
    await press(b, { act: 'loaf' });
    await go(room, 20);
    const state = watcher.client.state;
    const cats = [...state.cats.values()];
    expect(cats).toHaveLength(3 + clones.count);
    for (const cat of cats) {
      expect(Object.keys(cat.toJSON())).toEqual(['id', 'x', 'z', 'ry', 'action']);
      expect(cat.id).toMatch(/^[0-9a-f]{8}$/);
    }
    // refId는 붙인 순서대로 커진다. 목록과 같은 순서라 섞은 순서 말고는 알려 주는 것이 없다
    const refs = cats.map((cat) => (cat as unknown as Record<symbol, number>)[REF_ID]!);
    expect(new Set(refs).size).toBe(cats.length);
    expect(refs).toEqual([...refs].sort((x, y) => x - y));

    const everything =
      JSON.stringify(state.toJSON()) + list.map((f) => Buffer.from(f).toString('latin1')).join();
    for (const s of [a, b, c]) {
      expect(everything).not.toContain(s.playerId);
      // 세션 id는 명단에만 있고 씅질이와 이어지지 않는다
      expect(JSON.stringify(state.cats.toJSON())).not.toContain(s.client.sessionId);
      expect(of(s, 'identities')).toEqual([]);
      expect(of(s, 'self').map((m) => m.cat)).toEqual([catOf(room, s)]);
    }
    expect(watcher.heard).toEqual([]);
  });

  test('사람의 자리는 목록에서 판마다 달라진다', async () => {
    const code = newVillage();
    const [a, b] = [await sit(code), await sit(code)];
    const places = new Set<string>();
    for (let round = 0; round < 8; round++) {
      const room = await start(a, b);
      const order = [...room.state.cats.keys()];
      places.add([a, b].map((s) => order.indexOf(catOf(room, s))).join());
      room.match!.leave(b.client.sessionId);
      await go(room, 1);
      a.client.send('again');
      await sleep(80);
    }
    expect(places.size).toBeGreaterThan(4);
  });

  test('틱 사이에는 무엇을 하든 다른 사람에게 아무것도 가지 않고, 틱마다 한 번만 간다', async () => {
    const code = newVillage();
    const [a, b, c] = [await sit(code), await sit(code), await sit(code)];
    const room = await playing(5, a, b, c);
    const watcher = await sit(code);
    await settle();
    await go(room, 1);
    const [list, mine] = [frames(watcher), frames(c)];
    await press(a, { x: 1, act: 'punch' });
    for (let i = 0; i < 40; i++) a.client.send('input', { ...CLONE_STILL, seq: i });
    a.client.send('input', { x: 9 });
    a.client.send('ready', { on: true });
    a.client.send('pickMap', { map: 'cloneLiving' });
    a.client.send('again');
    const reconnect = await drop(b);
    const back = reconnect();
    await sleep(tickMs * 3);
    expect([list.length, mine.length]).toEqual([0, 0]);
    await go(room, 1);
    expect([list.length, mine.length]).toEqual([1, 1]);
    await back;
    expect(room.state.pick).toBe(MAP);
    expect(room.state.phase).toBe('playing');
  });

  test('정체 목록은 그 판에서 탈락한 사람에게만 가고, 새로 들어오면 구경꾼이다', async () => {
    const code = newVillage();
    const [a, b, c] = [await sit(code), await sit(code), await sit(code)];
    const room = await playing(2, a, b, c);
    const watcher = await sit(code);
    await hit(room, a, b);
    const left = [a, c].map((s) => ({
      member: s.client.sessionId,
      nickname: room.state.members.get(s.client.sessionId)!.nickname,
      cat: catOf(room, s),
    }));
    expect(of(b, 'identities')).toEqual([{ matchId: room.state.matchId, players: left }]);
    // 탈락한 뒤의 입력은 쓰지 않는다
    const acks = of(b, 'ack').length;
    await press(b, { x: 1 });
    await go(room, 1);
    expect(of(b, 'ack')).toHaveLength(acks);

    // 끊겼다 돌아오면 다시 받는다
    const back = await (await drop(b))();
    await go(room, 1);
    expect(of(back, 'identities')).toHaveLength(1);
    // 다른 탭으로 들어오면 앞 자리는 끊기고 정답 없이 구경한다
    const again = await sit(code, { playerId: b.playerId });
    await go(room, 2);
    expect(back.client.connection.isOpen).toBe(false);
    expect([again, watcher].flatMap((s) => [...of(s, 'identities'), ...of(s, 'self')])).toEqual([]);

    // 판에 남은 사람이 다른 탭으로 들어오면 그 자리는 탈락이고 새 자리도 구경꾼이다
    const tab = await sit(code, { playerId: c.playerId });
    await go(room, 1);
    expect(lastOf(a, 'result')).toMatchObject({ way: 'last', winner: a.client.sessionId });
    expect(of(c, 'identities')).toEqual([]);
    expect([...of(tab, 'self'), ...of(tab, 'identities')]).toEqual([]);
  });
});
