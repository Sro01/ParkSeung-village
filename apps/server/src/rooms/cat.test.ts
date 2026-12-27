import { defineServer } from '@colyseus/core';
import type { Room as ClientRoom } from '@colyseus/sdk';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import { dailyCatPlan, dayKey, mapSeats } from '@psv/game-core';
import {
  CHASE_GIVEUP_MS,
  CHASE_SPEED_FACTOR,
  DEFAULT_HOME_STYLE,
  DEFAULT_OUTFIT,
  EXCLUSIVE_COOLDOWN_MS,
  EXCLUSIVE_MAX_MS,
  GROUND_SEAT,
  isWalkable,
  MAPS,
  PLAYER_WALK_SPEED,
  PUBLIC_SEATED_MAX_MS,
  VILLAGE_ROOM,
  type CatMood,
  type JoinOptions,
  type Vec2,
} from '@psv/shared';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { getDb, type Db } from '../db/database';
import { claimHouse } from '../db/houses';
import { createVillage } from '../db/villages';
import { homeIdOf } from '../homeId';
import type { RoomState } from './state';
import { defineVillageRoom, type VillageRoom } from './VillageRoom';

/** 상태의 자리는 1/512m 칸이라 7.2가 딱 떨어지지 않는다 */
const HOME_DOOR = {
  x: expect.closeTo(MAPS.myroom.spawn.x, 2) as number,
  z: expect.closeTo(MAPS.myroom.spawn.z, 2) as number,
};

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
afterEach(async () => {
  await colyseus.cleanup();
});
afterAll(async () => {
  await colyseus.shutdown();
  db.close();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const DAY_MS = 24 * 3600 * 1000;

type Client = ClientRoom<VillageRoom, RoomState>;
type Logged = [type: string, message: Record<string, unknown>];

interface Joined {
  client: Client;
  id: string;
  log: Logged[];
}

let seq = 0;
async function join(patch: Partial<JoinOptions> = {}): Promise<Joined> {
  seq += 1;
  const client = (await colyseus.sdk.joinOrCreate(VILLAGE_ROOM, {
    kind: 'public',
    map: 'parkseung',
    playerId: `cat-secret-${seq}`,
    nickname: '주민',
    gender: 'female',
    outfit: { ...DEFAULT_OUTFIT },
    level: 1,
    ...patch,
  })) as Client;
  const log: Logged[] = [];
  client.onMessage('*', (type: string | number, message: Record<string, unknown>) => {
    log.push([String(type), message]);
  });
  await client.waitForInitialState();
  return { client, id: client.sessionId, log };
}

const serverRoom = (j: Joined) => colyseus.getRoomById(j.client.roomId) as unknown as VillageRoom;

async function waitFor<T>(fn: () => T | undefined, timeoutMs = 2000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = fn();
    if (v !== undefined) return v;
    if (Date.now() > end) throw new Error('기다리던 메시지가 오지 않음');
    await sleep(10);
  }
}

const messages = (j: Joined, type: string) => j.log.filter(([t]) => t === type).map(([, m]) => m);
const grants = (j: Joined) => messages(j, 'affinityGrant').map((m) => m.source);

/** 테스트용 시계: 실제 시각에서 시작해 앞으로만 간다(토큰 버킷이 거꾸로 가지 않게). 자동 틱은 끈다. */
function fakeClock(room: VillageRoom) {
  let t = Date.now();
  room.now = () => t;
  room.autoTick = false;
  return {
    now: () => t,
    advance(ms: number) {
      t += ms;
    },
    tick(ms = 100) {
      t += ms;
      room.tickCat();
    },
  };
}

/** 씅질이에게서 dist 안쪽(기본 1.2m)의 통행 칸에 주민을 놓는다 */
function placeNearCat(room: VillageRoom, id: string, dist = 1.2): Vec2 {
  const cat = { x: room.state.cat.x, z: room.state.cat.z };
  for (let r = dist; r > 0.2; r -= 0.2) {
    for (let a = 0; a < 16; a++) {
      const p = {
        x: cat.x + Math.cos((a / 16) * 2 * Math.PI) * r,
        z: cat.z + Math.sin((a / 16) * 2 * Math.PI) * r,
      };
      if (isWalkable(MAPS[room.mapId], p)) {
        const s = room.state.players.get(id)!;
        s.x = p.x;
        s.z = p.z;
        return p;
      }
    }
  }
  throw new Error('씅질이 곁에 통행 칸이 없음');
}

/** 같은 줄에서 연속으로 통행 가능한 len칸의 첫 칸 가운데 */
function openRun(len: number): Vec2 {
  const rows = MAPS.parkseung.blocked;
  for (let cz = 0; cz < rows.length; cz++) {
    const start = (rows[cz] ?? '').indexOf('.'.repeat(len));
    if (start >= 0) return { x: start + 0.5, z: cz + 0.5 };
  }
  throw new Error('통행 가능한 줄 없음');
}

/** 씅질이에게서 멀리(15m 넘게) 떨어진 통행 칸 */
function placeFar(room: VillageRoom, id: string): void {
  const map = MAPS.parkseung;
  const cat = { x: room.state.cat.x, z: room.state.cat.z };
  for (let cz = 1; cz < map.blocked.length; cz++) {
    for (let cx = 1; cx < (map.blocked[cz]?.length ?? 0); cx++) {
      const p = { x: cx + 0.5, z: cz + 0.5 };
      if (isWalkable(map, p) && Math.hypot(p.x - cat.x, p.z - cat.z) > 15) {
        const s = room.state.players.get(id)!;
        s.x = p.x;
        s.z = p.z;
        return;
      }
    }
  }
}

async function send(j: Joined, room: VillageRoom, type: string, message?: unknown) {
  const before = j.log.length;
  j.client.send(type, message);
  await room.waitForMessage(type);
  return before;
}

async function interact(j: Joined, room: VillageRoom, interaction: string) {
  const before = j.log.length;
  j.client.send('interact', { interaction });
  return waitFor(() => j.log.slice(before).find(([t]) => t === 'interactResult')?.[1]);
}

/** 오늘 이후 처음으로 기분이 mood인 날의 정오(KST) 시각 */
function nextDayWithMood(fromMs: number, mood: CatMood): number {
  for (let d = 1; d < 400; d++) {
    const t = fromMs + d * DAY_MS;
    if (dailyCatPlan(dayKey(t), MAPS.parkseung).mood === mood) return t;
  }
  throw new Error(`${mood}인 날이 없음`);
}

/** 그 주민이 추격당할 때까지 곁에 붙어 시간을 돌린다(요구 → 무시) */
async function driveToChase(room: VillageRoom, clock: ReturnType<typeof fakeClock>, j: Joined) {
  for (let i = 0; i < 6000; i++) {
    placeNearCat(room, j.id, 1);
    clock.tick(500);
    const cat = room.state.cat;
    if (cat.state === 'demand' && cat.targetId === j.id) {
      await send(j, room, 'ignoreDemand');
      clock.tick();
    }
    if (room.state.players.get(j.id)?.chased) return;
  }
  throw new Error('추격이 시작되지 않음');
}

describe('틱', () => {
  test('사람이 있을 때만 돌고, 유예 중인 사람만 남으면 멈췄다가 돌아오면 다시 돈다', async () => {
    const a = await join();
    const room = serverRoom(a);
    expect(room.catTicking).toBe(true);
    const before = { x: room.state.cat.x, z: room.state.cat.z };
    expect(isWalkable(MAPS.parkseung, before)).toBe(true);
    a.client.reconnection.enabled = false;
    const token = a.client.reconnectionToken;
    await a.client.leave(false);
    await sleep(100);
    expect(room.catTicking).toBe(false);
    await colyseus.sdk.reconnect(token);
    await sleep(100);
    expect(room.catTicking).toBe(true);
  });

  test('씅질이 위치는 여러 주민에게 같게 동기화된다', async () => {
    const a = await join();
    const b = await join();
    const room = serverRoom(a);
    for (let i = 0; i < 5; i++) {
      await sleep(300);
      const server = room.state.cat;
      for (const c of [a.client.state.cat, b.client.state.cat]) {
        // 패치 한 번(66ms) 사이 씅질이가 움직일 수 있는 거리(우다다 6m/s)에 전송 지연 여유
        expect(Math.hypot(c.x - server.x, c.z - server.z)).toBeLessThan(1);
        expect(c.mood).toBe(server.mood);
      }
    }
  });

  test('날짜가 바뀌면 기분이 그날 것으로 바뀐다', async () => {
    const a = await join();
    const room = serverRoom(a);
    const clock = fakeClock(room);
    const goodDay = nextDayWithMood(clock.now(), 'good');
    clock.advance(goodDay - clock.now());
    clock.tick();
    expect(room.state.cat.mood).toBe('good');
    const grumpyDay = nextDayWithMood(clock.now(), 'grumpy');
    clock.advance(grumpyDay - clock.now());
    clock.tick();
    expect(room.state.cat.mood).toBe('grumpy');
  });
});

describe('상호작용', () => {
  test('단계 미달은 거부하고, 멀리서 부르면 걸어와 곁에 닿은 뒤에 답한다', async () => {
    const a = await join({ level: 1 });
    const room = serverRoom(a);
    const clock = fakeClock(room);
    // 합류 지점이 씅질이 곁이면 첫 틱의 첫인사 grant가 섞이므로 먼저 멀리 둔다
    placeFar(room, a.id);
    clock.tick();
    placeNearCat(room, a.id);
    expect(await interact(a, room, 'scratchChin')).toEqual({
      interaction: 'scratchChin',
      ok: false,
      reason: 'level',
    });
    placeFar(room, a.id);
    clock.advance(2000);
    const before = await send(a, room, 'interact', { interaction: 'giveBugeo' });
    const answer = () => a.log.slice(before).find(([t]) => t === 'interactResult')?.[1];
    clock.tick();
    await sleep(50);
    expect(answer()).toBeUndefined();
    expect(room.state.cat).toMatchObject({ state: 'approach', targetId: a.id });
    expect(grants(a)).toEqual([]);
    for (let i = 0; i < 200 && room.state.cat.state !== 'eat'; i++) clock.tick();
    expect(await waitFor(answer)).toEqual({ interaction: 'giveBugeo', ok: true });
    const me = room.state.players.get(a.id)!;
    expect(Math.hypot(room.state.cat.x - me.x, room.state.cat.z - me.z)).toBeLessThan(1.5);
    await waitFor(() => (grants(a).includes('giveBugeo') ? true : undefined));
  });

  test('먼저 부른 사람에게 가는 중에는 busy, 먼저 부른 사람이 나가면 다시 부를 수 있다', async () => {
    const a = await join({ level: 1 });
    const b = await join({ level: 1 });
    const room = serverRoom(a);
    const clock = fakeClock(room);
    placeFar(room, a.id);
    placeFar(room, b.id);
    clock.tick();
    await send(a, room, 'interact', { interaction: 'pat' });
    expect(await interact(b, room, 'pat')).toMatchObject({ ok: false, reason: 'busy' });
    await a.client.leave();
    await sleep(100);
    clock.advance(2000);
    const before = await send(b, room, 'interact', { interaction: 'giveBugeo' });
    for (let i = 0; i < 200 && room.state.cat.state !== 'eat'; i++) clock.tick();
    expect(
      await waitFor(() => b.log.slice(before).find(([t]) => t === 'interactResult')?.[1]),
    ).toMatchObject({ ok: true });
  });

  test('받아들여지면 그 주민에게만 affinityGrant', async () => {
    const a = await join({ level: 1 });
    const b = await join();
    const room = serverRoom(a);
    const clock = fakeClock(room);
    placeFar(room, a.id);
    placeFar(room, b.id);
    clock.tick();
    placeNearCat(room, a.id);
    expect(await interact(a, room, 'giveBugeo')).toEqual({ interaction: 'giveBugeo', ok: true });
    await waitFor(() => (grants(a).includes('giveBugeo') ? true : undefined));
    await sleep(100);
    expect(grants(b)).toEqual([]);
  });

  test('하루 횟수를 넘겨도 받아 주되 친밀도는 주지 않고, 같은 playerId로 다시 들어와도 횟수 유지', async () => {
    const a = await join({ playerId: 'daily-limit-player' });
    const room = serverRoom(a);
    const clock = fakeClock(room);
    clock.tick();
    const bugeoGrants = (r: typeof a) => grants(r).filter((g) => g === 'giveBugeo').length;
    for (let i = 0; i < 3; i++) {
      clock.advance(2000);
      placeNearCat(room, a.id);
      expect(await interact(a, room, 'giveBugeo')).toMatchObject({ ok: true });
    }
    await waitFor(() => (bugeoGrants(a) === 3 ? true : undefined));
    clock.advance(2000);
    placeNearCat(room, a.id);
    expect(await interact(a, room, 'giveBugeo')).toMatchObject({ ok: true });
    await sleep(100);
    expect(bugeoGrants(a)).toBe(3);

    const again = await join({ playerId: 'daily-limit-player' });
    expect(again.client.roomId).toBe(a.client.roomId);
    clock.advance(2000);
    placeNearCat(room, again.id);
    expect(await interact(again, room, 'giveBugeo')).toMatchObject({ ok: true });
    await sleep(100);
    expect(bugeoGrants(again)).toBe(0);

    clock.advance(DAY_MS);
    clock.tick();
    placeNearCat(room, again.id);
    expect(await interact(again, room, 'giveBugeo')).toMatchObject({ ok: true });
    await waitFor(() => (bugeoGrants(again) === 1 ? true : undefined));
  });

  test('물리면 ok:false(bitten)이고 grant가 없다', async () => {
    const a = await join({
      outfit: { top: 'top_short_white', bottom: 'bottom_short_khaki', hat: null },
    });
    const room = serverRoom(a);
    const clock = fakeClock(room);
    clock.advance(nextDayWithMood(clock.now(), 'grumpy') - clock.now());
    clock.tick();
    expect(room.state.cat.mood).toBe('grumpy');
    let bitten = false;
    for (let i = 0; i < 10 && !bitten; i++) {
      clock.advance(2000);
      placeNearCat(room, a.id);
      const result = await interact(a, room, 'pat');
      bitten = result.reason === 'bitten';
    }
    expect(bitten).toBe(true);
    const bites = messages(a, 'catEvent').filter((e) => e.type === 'bite');
    expect(bites[0]).toMatchObject({ type: 'bite', playerId: a.id });
    const oks = messages(a, 'interactResult').filter((m) => m.ok).length;
    expect(grants(a).filter((s) => s === 'pat')).toHaveLength(oks);
  });

  test('첫 인사는 3m 안에 들면 하루 한 번, 환영 애옹은 방 전체에', async () => {
    const a = await join();
    const b = await join();
    const room = serverRoom(a);
    const clock = fakeClock(room);
    placeFar(room, a.id);
    placeFar(room, b.id);
    clock.tick();
    expect(grants(a)).toEqual([]);
    placeNearCat(room, a.id);
    clock.tick();
    await waitFor(() => (grants(a).includes('dailyGreeting') ? true : undefined));
    await waitFor(() =>
      messages(b, 'catEvent').some((e) => e.type === 'meow') ? true : undefined,
    );
    for (let i = 0; i < 5; i++) {
      placeNearCat(room, a.id);
      clock.tick();
    }
    await sleep(100);
    expect(grants(a).filter((s) => s === 'dailyGreeting')).toHaveLength(1);
    clock.advance(DAY_MS);
    placeNearCat(room, a.id);
    clock.tick();
    placeNearCat(room, a.id);
    clock.tick();
    await waitFor(() =>
      grants(a).filter((s) => s === 'dailyGreeting').length === 2 ? true : undefined,
    );
  });
});

describe('독점', () => {
  test('멀리서 뽑히면 걸어온 뒤에 시작하고, 떨어진 사람은 바로 busy', async () => {
    const a = await join({ level: 5 });
    const b = await join({ level: 5 });
    const room = serverRoom(a);
    const clock = fakeClock(room);
    placeFar(room, a.id);
    placeFar(room, b.id);
    clock.tick();
    await send(a, room, 'requestExclusive', { kind: 'hold' });
    await send(b, room, 'requestExclusive', { kind: 'hold' });
    clock.tick();
    const winner = room.state.cat.targetId === a.id ? a : b;
    const loser = winner === a ? b : a;
    expect(room.state.cat).toMatchObject({ state: 'approach', targetId: winner.id });
    expect(await waitFor(() => messages(loser, 'interactResult')[0])).toMatchObject({
      reason: 'busy',
    });
    expect(messages(winner, 'interactResult')).toEqual([]);
    const me = room.state.players.get(winner.id)!;
    for (let i = 0; i < 200 && me.exclusive === ''; i++) clock.tick();
    expect(me.exclusive).toBe('hold');
    expect(await waitFor(() => messages(winner, 'interactResult')[0])).toMatchObject({ ok: true });
  });

  async function twoWalkers() {
    const a = await join({ level: 4 });
    const b = await join({ level: 4 });
    const room = serverRoom(a);
    const clock = fakeClock(room);
    clock.tick();
    placeNearCat(room, a.id);
    placeNearCat(room, b.id);
    return { a, b, room, clock };
  }

  async function walkWinner() {
    const ctx = await twoWalkers();
    const { a, b, room, clock } = ctx;
    await send(a, room, 'requestExclusive', { kind: 'walk' });
    await send(b, room, 'requestExclusive', { kind: 'walk' });
    clock.tick();
    const walkers = [a, b].filter((j) => room.state.players.get(j.id)?.exclusive === 'walk');
    expect(walkers).toHaveLength(1);
    const winner = walkers[0]!;
    const loser = winner === a ? b : a;
    await waitFor(() =>
      messages(a, 'interactResult').length && messages(b, 'interactResult').length
        ? true
        : undefined,
    );
    return { ...ctx, winner, loser };
  }

  test('추첨 결과는 틱 뒤에 한 번만: 당첨자만 ok, 진 사람은 busy', async () => {
    const { a, b, room, clock } = await twoWalkers();
    await send(a, room, 'requestExclusive', { kind: 'walk' });
    await send(b, room, 'requestExclusive', { kind: 'walk' });
    await sleep(100);
    expect(messages(a, 'interactResult')).toEqual([]);
    expect(messages(b, 'interactResult')).toEqual([]);
    clock.tick();
    await waitFor(() =>
      messages(a, 'interactResult').length && messages(b, 'interactResult').length
        ? true
        : undefined,
    );
    const winner = room.state.players.get(a.id)?.exclusive === 'walk' ? a : b;
    const loser = winner === a ? b : a;
    expect(messages(winner, 'interactResult')).toEqual([{ interaction: 'walk', ok: true }]);
    expect(messages(loser, 'interactResult')).toEqual([
      { interaction: 'walk', ok: false, reason: 'busy' },
    ]);
    clock.tick();
    await sleep(100);
    expect(messages(a, 'interactResult')).toHaveLength(1);
    expect(messages(b, 'interactResult')).toHaveLength(1);
  });

  test('같은 틱 두 명 산책 요청 → 한 명만 exclusive=walk, 씅질이는 따라간다', async () => {
    const { room, winner } = await walkWinner();
    expect(room.state.cat.state).toBe('follow');
    expect(room.state.cat.targetId).toBe(winner.id);
    await waitFor(() =>
      messages(winner, 'catEvent').find(
        (e) => e.type === 'exclusiveStart' && e.playerId === winner.id,
      ),
    );
  });

  test('단계가 모자라면 독점 요청 거부', async () => {
    const a = await join({ level: 3 });
    const room = serverRoom(a);
    const clock = fakeClock(room);
    clock.tick();
    placeNearCat(room, a.id);
    a.client.send('requestExclusive', { kind: 'walk' });
    expect(await waitFor(() => messages(a, 'interactResult')[0])).toMatchObject({
      ok: false,
      reason: 'level',
    });
  });

  test('산책 중 퇴장 → 즉시 해제, 쿨다운 동안 거부, 쿨다운 뒤 다른 주민 수락', async () => {
    const { room, clock, winner, loser } = await walkWinner();
    await winner.client.leave();
    await sleep(100);
    expect(room.state.cat.state).not.toBe('follow');
    expect(room.state.cat.targetId).not.toBe(winner.id);
    await waitFor(() =>
      messages(loser, 'catEvent').find((e) => e.type === 'exclusiveEnd' && e.reason === 'left'),
    );

    clock.advance(1000);
    placeNearCat(room, loser.id);
    const n = messages(loser, 'interactResult').length;
    loser.client.send('requestExclusive', { kind: 'walk' });
    expect(await waitFor(() => messages(loser, 'interactResult')[n])).toMatchObject({
      ok: false,
      reason: 'busy',
    });

    clock.advance(EXCLUSIVE_COOLDOWN_MS);
    clock.tick();
    placeNearCat(room, loser.id);
    await send(loser, room, 'requestExclusive', { kind: 'walk' });
    clock.tick();
    expect(await waitFor(() => messages(loser, 'interactResult')[n + 1])).toMatchObject({
      ok: true,
    });
    expect(room.state.players.get(loser.id)?.exclusive).toBe('walk');
  });

  test('산책 중 연결이 끊기면(재접속 유예 중이어도) 즉시 해제', async () => {
    const { room, winner } = await walkWinner();
    winner.client.reconnection.enabled = false;
    await winner.client.leave(false);
    await sleep(100);
    expect(room.state.players.get(winner.id)?.exclusive).toBe('');
    expect(room.state.cat.state).not.toBe('follow');
  });

  test('150초가 다 되면 끝나고 그 주민에게 affinityGrant walk', async () => {
    const { room, clock, winner, loser } = await walkWinner();
    clock.advance(EXCLUSIVE_MAX_MS);
    clock.tick();
    expect(room.state.players.get(winner.id)?.exclusive).toBe('');
    await waitFor(() => (grants(winner).includes('walk') ? true : undefined));
    await sleep(100);
    expect(grants(loser)).not.toContain('walk');
  });

  test('시작하자마자 끝내면 grant가 없다', async () => {
    const { room, clock, winner } = await walkWinner();
    clock.advance(1000);
    await send(winner, room, 'endExclusive');
    expect(room.state.players.get(winner.id)?.exclusive).toBe('');
    await sleep(100);
    expect(grants(winner)).not.toContain('walk');
  });
});

describe('무릎 앉히기·같이 낮잠의 최대 시간', () => {
  async function seat(patch: Partial<JoinOptions>) {
    const a = await join({ level: 6, ...patch });
    const room = serverRoom(a);
    const clock = fakeClock(room);
    clock.tick();
    placeNearCat(room, a.id);
    expect(await interact(a, room, 'lapSit')).toMatchObject({ ok: true });
    clock.tick();
    expect(room.state.cat).toMatchObject({ state: 'lapSit', targetId: a.id });
    return { a, room, clock };
  }

  test.each(['parkseung', 'dong101'] as const)(
    '공개 채널(%s)은 3분이 지나면 씅질이가 일어나고 친밀도는 그대로다',
    async (map) => {
      const { a, room, clock } = await seat({ map });
      clock.tick(PUBLIC_SEATED_MAX_MS - 200);
      expect(room.state.cat.state).toBe('lapSit');
      clock.tick(100);
      expect(room.state.cat.state).not.toBe('lapSit');
      await waitFor(() => (grants(a).includes('lapSit') ? true : undefined));
      await sleep(100);
      expect(grants(a).filter((g) => g === 'lapSit')).toHaveLength(1);
    },
  );

  test('친구 마을은 주민이 움직일 때까지 이어진다', async () => {
    const { a, room, clock } = await seat({
      kind: 'friend',
      code: createVillage(db, 'owner', Date.now(), Math.random),
    });
    clock.tick(PUBLIC_SEATED_MAX_MS * 5);
    expect(room.state.cat.state).toBe('lapSit');
    room.state.players.get(a.id)!.x += 0.4;
    clock.tick();
    expect(room.state.cat.state).not.toBe('lapSit');
  });
});

describe('추격', () => {
  test('요구를 무시하면 추격: chased 표시, 쓰다듬기 거부·grant 없음, 이동 속도 상한 0.6배', async () => {
    const a = await join({ level: 2 });
    const room = serverRoom(a);
    const clock = fakeClock(room);
    await driveToChase(room, clock, a);
    const me = room.state.players.get(a.id)!;
    expect(me.chased).toBe(true);
    expect(room.state.cat.state).toBe('chase');
    await waitFor(() =>
      messages(a, 'catEvent').find((e) => e.type === 'chaseStart' && e.playerId === a.id),
    );

    const before = grants(a).length;
    placeNearCat(room, a.id);
    clock.advance(2000);
    expect(await interact(a, room, 'petHead')).toMatchObject({ ok: false, reason: 'chased' });
    await sleep(100);
    expect(grants(a)).toHaveLength(before);

    // 거리 예산을 거의 다 쓴 뒤 0.5초에 걷기 속도 × 0.625m: 평소 속도면 되지만 추격 중엔 거부
    const chasedCap = PLAYER_WALK_SPEED * CHASE_SPEED_FACTOR * 1.25;
    const first = chasedCap - 0.1;
    const second = PLAYER_WALK_SPEED * 1.25 * 0.5;
    const run = openRun(Math.ceil(first + second) + 2);
    me.x = run.x;
    me.z = run.z;
    await send(a, room, 'move', { x: run.x + first, z: run.z, ry: 0 });
    expect(me.x).toBeCloseTo(run.x + first, 2);
    clock.advance(500);
    await send(a, room, 'move', { x: run.x + first + second, z: run.z, ry: 0 });
    expect(me.x).toBeCloseTo(run.x + first, 2);
  });

  test('다른 주민이 북어를 드리면 해제되고 방 전체에 rescued 토스트, 구한 주민에게 grant', async () => {
    const a = await join({ level: 2 });
    const b = await join({ level: 1 });
    const room = serverRoom(a);
    const clock = fakeClock(room);
    placeFar(room, b.id);
    await driveToChase(room, clock, a);
    placeNearCat(room, b.id);
    clock.advance(2000);
    expect(await interact(b, room, 'giveBugeo')).toMatchObject({ ok: true });
    expect(room.state.players.get(a.id)?.chased).toBe(false);
    const toast = await waitFor(() => messages(a, 'toast').find((t) => t.kind === 'rescued'));
    expect(toast).toEqual({ kind: 'rescued', params: { rescuer: b.id, rescued: a.id } });
    await waitFor(() => messages(b, 'toast').find((t) => t.kind === 'rescued'));
    await waitFor(() => (grants(b).includes('giveBugeo') ? true : undefined));
  });

  test('추격 대상이 직접 북어를 드려도 grant는 없고, 북어 뒤 팡팡으로 풀면 chaseReleased', async () => {
    const a = await join({ level: 2 });
    const room = serverRoom(a);
    const clock = fakeClock(room);
    await driveToChase(room, clock, a);
    placeNearCat(room, a.id);
    clock.advance(2000);
    const before = grants(a).length;
    expect(await interact(a, room, 'giveBugeo')).toMatchObject({ ok: true });
    expect(room.state.players.get(a.id)?.chased).toBe(true);
    await send(a, room, 'patResult', { taps: 12, windowMs: 3000 });
    expect(room.state.players.get(a.id)?.chased).toBe(false);
    await waitFor(() => messages(a, 'toast').find((t) => t.kind === 'chaseReleased'));
    await sleep(100);
    expect(grants(a)).toHaveLength(before);
  });

  test('60초가 지나면 gaveUp, 그 주민에게만 catGaveUp 토스트', async () => {
    const a = await join({ level: 2 });
    const b = await join();
    const room = serverRoom(a);
    const clock = fakeClock(room);
    placeFar(room, b.id);
    await driveToChase(room, clock, a);
    clock.advance(CHASE_GIVEUP_MS);
    placeNearCat(room, a.id);
    clock.tick();
    expect(room.state.players.get(a.id)?.chased).toBe(false);
    await waitFor(() => messages(a, 'toast').find((t) => t.kind === 'catGaveUp'));
    await waitFor(() =>
      messages(b, 'catEvent').find((e) => e.type === 'chaseEnd' && e.reason === 'gaveUp'),
    );
    expect(messages(b, 'toast').some((t) => t.kind === 'catGaveUp')).toBe(false);
  });

  test('요구를 무시한 직후(틱 전) 독점을 요청해도 추격 시작이 빠지지 않는다', async () => {
    const a = await join({ level: 4 });
    const room = serverRoom(a);
    const clock = fakeClock(room);
    for (let i = 0; i < 6000; i++) {
      placeNearCat(room, a.id, 1);
      clock.tick(500);
      if (room.state.cat.state === 'demand' && room.state.cat.targetId === a.id) break;
    }
    expect(room.state.cat.targetId).toBe(a.id);
    await send(a, room, 'ignoreDemand');
    await send(a, room, 'requestExclusive', { kind: 'walk' });
    expect(room.state.players.get(a.id)?.chased).toBe(true);
    await waitFor(() =>
      messages(a, 'catEvent').find((e) => e.type === 'chaseStart' && e.playerId === a.id),
    );
    expect(await waitFor(() => messages(a, 'interactResult')[0])).toMatchObject({
      ok: false,
      reason: 'busy',
    });
  });

  test('벤치에 앉아 있다가 쫓기기 시작하면 바로 일어나고, 쫓기는 동안에는 못 앉는다', async () => {
    const a = await join({ level: 2 });
    const room = serverRoom(a);
    const clock = fakeClock(room);
    const me = room.state.players.get(a.id)!;
    for (let i = 0; i < 6000 && room.state.cat.state !== 'demand'; i++) {
      placeNearCat(room, a.id, 1);
      clock.tick(500);
    }
    expect(room.state.cat).toMatchObject({ state: 'demand', targetId: a.id });
    const bench = mapSeats(MAPS.parkseung)[0]!;
    const stand = { x: bench.x, z: bench.z + 1.5 };
    Object.assign(me, stand);
    await send(a, room, 'seat', { seat: bench.key });
    expect(me.seat).toBe(bench.key);
    await send(a, room, 'ignoreDemand');
    clock.tick();
    expect(me).toMatchObject({ chased: true, seat: '' });
    expect(me.z).toBeCloseTo(stand.z, 2);
    clock.advance(1000);
    await send(a, room, 'seat', { seat: bench.key });
    expect(me.seat).toBe('');
  });

  test('추격 대상의 연결이 끊기면 즉시 풀린다', async () => {
    const a = await join({ level: 2 });
    const room = serverRoom(a);
    const clock = fakeClock(room);
    await driveToChase(room, clock, a);
    a.client.reconnection.enabled = false;
    await a.client.leave(false);
    await sleep(100);
    expect(room.state.players.get(a.id)?.chased).toBe(false);
    expect(room.state.cat.state).not.toBe('chase');
  });
});

describe('팡팡 결과(patResult)', () => {
  test('멀리서 보낸 팡팡 결과는 무시: 씅질이가 묶이지 않는다', async () => {
    const near = await join();
    const far = await join();
    const room = serverRoom(near);
    const clock = fakeClock(room);
    clock.tick();
    placeNearCat(room, far.id);
    clock.advance(1000);
    expect(await interact(far, room, 'giveBugeo')).toMatchObject({ ok: true });
    placeFar(room, far.id);
    clock.tick(2000);
    await send(far, room, 'patResult', { taps: 10, windowMs: 3000 });
    expect(room.state.cat.state).not.toBe('reactPat');
  });

  test('곁에 있어도 북어·팡팡 없이 보낸 결과는 무시, 북어를 드린 뒤엔 반응', async () => {
    const a = await join();
    const room = serverRoom(a);
    const clock = fakeClock(room);
    clock.tick();
    placeNearCat(room, a.id);
    clock.tick(2000);
    await send(a, room, 'patResult', { taps: 10, windowMs: 3000 });
    expect(room.state.cat.state).not.toBe('reactPat');
    placeNearCat(room, a.id);
    expect(await interact(a, room, 'giveBugeo')).toMatchObject({ ok: true });
    clock.tick(2000);
    placeNearCat(room, a.id);
    await send(a, room, 'patResult', { taps: 10, windowMs: 3000 });
    expect(room.state.cat.state).toBe('reactPat');
  });
});

describe('견고함', () => {
  test('틀린 모양의 씅질이 메시지에도 방이 살아 있다', async () => {
    const a = await join();
    const room = serverRoom(a);
    for (const [type, payload] of [
      ['interact', { interaction: 'kick' }],
      ['interact', 'pat'],
      ['patResult', { taps: 1000, windowMs: 1 }],
      ['patResult', { taps: -1, windowMs: 3000 }],
      ['requestExclusive', { kind: 'pat' }],
      ['endExclusive', 'x'],
      ['ignoreDemand', [1]],
    ] as const) {
      a.client.send(type, payload);
    }
    await send(a, room, 'ignoreDemand', {});
    expect(room.clients).toHaveLength(1);
  });

  test('브로드캐스트·상태 어디에도 원본 playerId가 없다', async () => {
    const a = await join({ level: 4, playerId: 'super-secret-cat-player' });
    const room = serverRoom(a);
    const clock = fakeClock(room);
    clock.tick();
    clock.tick();
    placeNearCat(room, a.id);
    await interact(a, room, 'pat');
    await send(a, room, 'requestExclusive', { kind: 'walk' });
    clock.tick();
    await waitFor(() => (messages(a, 'interactResult').length >= 2 ? true : undefined));
    await sleep(150);
    expect(JSON.stringify(a.log)).not.toContain('super-secret');
    expect(JSON.stringify(a.client.state.toJSON())).not.toContain('super-secret');
    expect(a.log.some(([t]) => t === 'catEvent')).toBe(true);
  });
});

describe('마이룸 초대', () => {
  async function homeWith(ownerLevel: number, guestLevel = 7) {
    const ownerId = `cat-home-${seq}`;
    const code = createVillage(db, ownerId, Date.now(), Math.random);
    claimHouse(db, code, ownerId, 0, 1);
    const at = { kind: 'friend', map: 'myroom', code } as const;
    const owner = await join({ ...at, playerId: ownerId, level: ownerLevel });
    const guest = await join({ ...at, home: homeIdOf(ownerId), level: guestLevel });
    const room = serverRoom(owner);
    return { owner, guest, room, clock: fakeClock(room) };
  }

  test('초대는 7단계만, 초대 전에는 상호작용이 busy', async () => {
    const { owner, guest, room, clock } = await homeWith(6, 6);
    expect(await interact(guest, room, 'pat')).toEqual({
      interaction: 'pat',
      ok: false,
      reason: 'busy',
    });
    await send(guest, room, 'inviteCat', { here: true });
    await send(owner, room, 'inviteCat', { here: true });
    expect(room.state.catHere).toBe(false);
    room.state.players.get(owner.id)!.level = 7;
    clock.advance(5000);
    await send(owner, room, 'inviteCat', { here: true });
    expect(room.state.catHere).toBe(true);
    expect(room.catTicking).toBe(true);
    expect(room.state.cat).toMatchObject(HOME_DOOR);
    clock.tick();
    clock.tick();
    expect(room.state.cat.targetId).toBe(owner.id);
    // 집사가 아닌 손님은 배웅도 못 한다
    clock.advance(5000);
    await send(guest, room, 'inviteCat', { here: false });
    expect(room.state.catHere).toBe(true);
    await send(owner, room, 'inviteCat', { here: false });
    expect(room.state.catHere).toBe(false);
  });

  test('7단계 손님도 초대하고 배웅한다. 7단계가 아닌 주인은 배웅만 한다', async () => {
    const { owner, guest, room, clock } = await homeWith(3);
    await send(guest, room, 'inviteCat', { here: true });
    expect(room.state.catHere).toBe(true);
    clock.tick();
    clock.tick();
    expect(room.state.cat.targetId).toBe(guest.id);
    await send(owner, room, 'inviteCat', { here: false });
    expect(room.state.catHere).toBe(false);
    await send(owner, room, 'inviteCat', { here: true });
    expect(room.state.catHere).toBe(false);
    await send(guest, room, 'inviteCat', { here: true });
    await send(guest, room, 'inviteCat', { here: false });
    expect(room.state.catHere).toBe(false);
  });

  test('초대와 배웅을 연달아 눌러도 버려지지 않는다', async () => {
    const { owner, room } = await homeWith(7);
    for (const here of [true, false, true, false, true]) {
      await send(owner, room, 'inviteCat', { here });
      expect(room.state.catHere).toBe(here);
    }
  });

  test('집에서는 친밀도를 주지 않고, 배웅하면 안고 있던 주민을 놓아 준다', async () => {
    const { owner, guest, room, clock } = await homeWith(7);
    await send(owner, room, 'inviteCat', { here: true });
    for (let i = 0; i < 100; i++) clock.tick();
    placeNearCat(room, guest.id);
    expect(await interact(guest, room, 'petHead')).toMatchObject({ ok: true });
    for (let i = 0; i < 50; i++) clock.tick();

    placeNearCat(room, guest.id);
    await send(guest, room, 'requestExclusive', { kind: 'hold' });
    clock.tick();
    expect(room.state.players.get(guest.id)?.exclusive).toBe('hold');
    clock.advance(EXCLUSIVE_MAX_MS - 1000);
    await send(guest, room, 'endExclusive');
    expect(room.state.players.get(guest.id)?.exclusive).toBe('');

    clock.tick(EXCLUSIVE_COOLDOWN_MS + 1000);
    placeNearCat(room, guest.id);
    await send(guest, room, 'requestExclusive', { kind: 'hold' });
    clock.tick();
    expect(room.state.players.get(guest.id)?.exclusive).toBe('hold');
    await send(owner, room, 'inviteCat', { here: false });
    expect(room.state.catHere).toBe(false);
    expect(room.catTicking).toBe(false);
    expect(room.state.players.get(guest.id)?.exclusive).toBe('');
    await sleep(50);
    expect(messages(guest, 'catEvent')).toContainEqual({
      type: 'exclusiveEnd',
      playerId: guest.id,
      reason: 'left',
    });
    expect([...grants(owner), ...grants(guest)]).toEqual([]);
  });

  test('추첨을 기다리던 요청은 배웅될 때 busy로 답을 받는다', async () => {
    const { owner, guest, room } = await homeWith(7);
    await send(owner, room, 'inviteCat', { here: true });
    placeNearCat(room, guest.id);
    const before = await send(guest, room, 'requestExclusive', { kind: 'hold' });
    await send(owner, room, 'inviteCat', { here: false });
    expect(
      await waitFor(() => guest.log.slice(before).find(([t]) => t === 'interactResult')?.[1]),
    ).toEqual({ interaction: 'hold', ok: false, reason: 'busy' });
  });
});

test('마이룸 배치가 바뀌어 구석에 갇힌 씅질이는 문 앞으로, 안겨 있으면 그대로', async () => {
  const code = createVillage(db, 'cat-corner', Date.now(), Math.random);
  claimHouse(db, code, 'cat-corner', 0, 1);
  const owner = await join({
    kind: 'friend',
    map: 'myroom',
    code,
    playerId: 'cat-corner',
    level: 7,
  });
  const room = serverRoom(owner);
  const clock = fakeClock(room);
  await send(owner, room, 'inviteCat', { here: true });
  // 씅질이를 안고 북서쪽 구석에 데려다 놓는다
  Object.assign(room.state.players.get(owner.id)!, MAPS.myroom.spawn);
  await send(owner, room, 'requestExclusive', { kind: 'hold' });
  clock.tick();
  Object.assign(room.state.players.get(owner.id)!, { x: 1.5, z: 1.5 });
  clock.tick();
  expect(room.state.cat).toMatchObject({ x: 1.5, z: 1.5, state: 'held' });
  const walls = [
    { id: 'furn_bookshelf', x: 1, z: 2, rot: 0 },
    { id: 'furn_lamp', x: 2, z: 1, rot: 0 },
  ];
  await send(owner, room, 'homeLayout', { layout: walls, style: DEFAULT_HOME_STYLE });
  expect(room.state.cat).toMatchObject({ x: 1.5, z: 1.5 });

  await send(owner, room, 'homeLayout', { layout: [], style: DEFAULT_HOME_STYLE });
  Object.assign(room.state.players.get(owner.id)!, { x: 1.5, z: 1.5 });
  clock.tick();
  await send(owner, room, 'endExclusive');
  expect(room.state.cat).toMatchObject({ x: 1.5, z: 1.5 });
  await send(owner, room, 'homeLayout', { layout: walls, style: DEFAULT_HOME_STYLE });
  expect(room.state.cat).toMatchObject(HOME_DOOR);
});

describe('마이룸 가구를 함께 쓰기', () => {
  const bed = { id: 'furn_bed', x: 1, z: 1, rot: 0 };
  const sofa = { id: 'furn_sofa', x: 7, z: 1, rot: 0 };

  async function home(...layout: object[]) {
    const ownerId = `cat-share-${seq}`;
    const code = createVillage(db, ownerId, Date.now(), Math.random);
    claimHouse(db, code, ownerId, 0, 1);
    const at = { kind: 'friend', map: 'myroom', code } as const;
    const owner = await join({ ...at, playerId: ownerId, level: 7 });
    const guest = await join({ ...at, home: homeIdOf(ownerId), level: 7 });
    const room = serverRoom(owner);
    const clock = fakeClock(room);
    const o = room.state.players.get(owner.id)!;
    const g = room.state.players.get(guest.id)!;
    const setLayout = async (...items: object[]) => {
      clock.advance(1000);
      await send(owner, room, 'homeLayout', { layout: items, style: DEFAULT_HOME_STYLE });
    };
    const invite = async (here: boolean) => {
      clock.advance(1000);
      await send(owner, room, 'inviteCat', { here });
    };
    const sit = async (j: Joined, seat: string | null) => {
      clock.advance(1000);
      await send(j, room, 'seat', { seat });
    };
    const catTo = (...spots: string[]) => {
      for (let i = 0; i < 20_000; i++) {
        clock.tick();
        if (spots.includes(room.state.cat.spot)) return;
      }
      throw new Error(`씅질이가 ${spots.join('·')}에 가지 않음`);
    };
    await setLayout(...layout);
    // 비비러 다니지 않게 멀리 둔다
    Object.assign(o, { x: 10.5, z: 8.5 });
    Object.assign(g, { x: 10.5, z: 7.5 });
    await invite(true);
    return { owner, guest, room, clock, o, g, setLayout, invite, sit, catTo };
  }

  test('누운 사람 옆으로 와서 쉬되 그 자리에는 안 올라간다', async () => {
    const { guest, room, clock, g, sit, catTo } = await home(bed);
    Object.assign(g, { x: 3.5, z: 2.5 });
    await sit(guest, 'furn_bed:1');
    expect(g.seat).toBe('furn_bed:1');
    catTo('furn_bed:0');
    expect(room.state.cat).toMatchObject({ x: 1.5, z: 2.5 });
    for (let i = 0; i < 6000; i++) {
      clock.tick();
      const { x, z } = room.state.cat;
      expect(Math.hypot(x - 2.5, z - 2.5)).toBeGreaterThan(0.5);
    }
  });

  test('씅질이가 쉬는 자리에는 못 앉고 같은 가구의 옆자리에는 앉는다. 앉아도 씅질이는 그대로 있다', async () => {
    const { guest, room, g, sit, catTo } = await home(sofa);
    catTo('furn_sofa:1');
    Object.assign(g, { x: 8.5, z: 3 });
    await sit(guest, 'furn_sofa:1');
    expect(g.seat).toBe('');
    await sit(guest, 'furn_sofa:0');
    expect(g.seat).toBe('furn_sofa:0');
    expect(room.state.cat).toMatchObject({ x: 8.5, z: 1.5, spot: 'furn_sofa:1' });
  });

  test('앉은 채 상호작용하고 거리는 앉은 자리로 잰다', async () => {
    const { guest, room, clock, g, sit, catTo } = await home(sofa, bed);
    catTo('furn_sofa:1');
    Object.assign(g, { x: 8.5, z: 3 });
    await sit(guest, 'furn_sofa:0');
    // 서 있던 곳은 멀어도 앉은 자리가 가깝다
    Object.assign(g, { x: 1.5, z: 8.5 });
    expect(await interact(guest, room, 'petHead')).toMatchObject({ ok: true });
    expect(g.seat).toBe('furn_sofa:0');
    expect(room.state.cat).toMatchObject({ state: 'reactPet', spot: 'furn_sofa:1' });
    // 거꾸로 서 있던 곳이 가까워도 앉은 자리가 멀다
    clock.advance(1000);
    Object.assign(g, { x: 3.5, z: 2.5 });
    await sit(guest, 'furn_bed:0');
    expect(g.seat).toBe('furn_bed:0');
    Object.assign(g, { x: 8.5, z: 3 });
    clock.tick();
    await send(guest, room, 'interact', { interaction: 'petHead' });
    clock.tick();
    expect(room.state.cat).toMatchObject({ targetId: guest.id });
    expect(messages(guest, 'interactResult')).toHaveLength(1);
  });

  test('무릎에는 앉은 채 올리고, 자세가 안 맞는 낮잠은 일어나 바닥에서 한다', async () => {
    const { guest, room, clock, g, sit, catTo } = await home(sofa);
    catTo('furn_sofa:1');
    Object.assign(g, { x: 8.5, z: 3 });
    await sit(guest, 'furn_sofa:0');
    clock.tick();
    expect(await interact(guest, room, 'lapSit')).toMatchObject({ ok: true });
    for (let i = 0; i < 100; i++) clock.tick();
    expect(g.seat).toBe('furn_sofa:0');
    expect(room.state.cat).toMatchObject({ state: 'lapSit', spot: '', targetId: guest.id });
    expect(room.state.cat.x).toBeCloseTo(7.7, 2);
    expect(await interact(guest, room, 'napTogether')).toMatchObject({ ok: true });
    expect(g.seat).toBe('');
    for (let i = 0; i < 100; i++) clock.tick();
    expect(room.state.cat).toMatchObject({ state: 'bellyNap', x: 8.5, z: 3 });
  });

  test('침대에 누운 채 무릎에 앉히고 낮잠을 자도 침대에서 내려오지 않는다', async () => {
    const { guest, room, clock, g, sit, catTo } = await home(bed);
    Object.assign(g, { x: 3.5, z: 2.5 });
    await sit(guest, 'furn_bed:1');
    catTo('furn_bed:0');
    clock.tick();
    for (const [kind, state] of [
      ['lapSit', 'lapSit'],
      ['napTogether', 'bellyNap'],
    ] as const) {
      expect(await interact(guest, room, kind)).toMatchObject({ ok: true });
      for (let i = 0; i < 100; i++) clock.tick();
      expect(g.seat).toBe('furn_bed:1');
      expect(room.state.cat).toMatchObject({ state, targetId: guest.id });
    }
  });

  test('앉은 채 안기를 신청해 뽑히면 일어나고, 안고 있는 동안에는 못 앉는다', async () => {
    const { guest, room, clock, g, sit, catTo } = await home(sofa);
    catTo('furn_sofa:1');
    Object.assign(g, { x: 8.5, z: 3 });
    await sit(guest, 'furn_sofa:0');
    clock.tick();
    await send(guest, room, 'requestExclusive', { kind: 'hold' });
    expect(g.seat).toBe('furn_sofa:0');
    clock.tick();
    expect(g).toMatchObject({ exclusive: 'hold', seat: '' });
    expect(room.state.cat).toMatchObject({ state: 'held', spot: '', x: 8.5, z: 3 });
    await sit(guest, 'furn_sofa:0');
    expect(g.seat).toBe('');
  });

  test('바닥에 앉은 사람의 무릎에도 올라오고, 낮잠은 일어나 눕고, 그동안은 바닥에 못 앉는다', async () => {
    const { guest, room, clock, g, sit, catTo } = await home(sofa);
    catTo('furn_sofa:1');
    Object.assign(g, { x: 8.5, z: 3 });
    clock.tick();
    await sit(guest, GROUND_SEAT);
    expect(g.seat).toBe(GROUND_SEAT);
    await send(guest, room, 'interact', { interaction: 'lapSit' });
    for (let i = 0; i < 50 && room.state.cat.state !== 'lapSit'; i++) clock.tick();
    expect(room.state.cat).toMatchObject({ state: 'lapSit', targetId: guest.id });
    expect(g.seat).toBe(GROUND_SEAT);
    expect(await interact(guest, room, 'napTogether')).toMatchObject({ ok: true });
    expect(g.seat).toBe('');
    await sit(guest, GROUND_SEAT);
    expect(g.seat).toBe('');
    // 제자리에서 일어나도 씅질이가 내려온다
    expect(room.state.cat.state).toBe('bellyNap');
    await sit(guest, null);
    expect(room.state.cat).toMatchObject({ state: 'idle', targetId: '' });
  });

  test('배치가 바뀌거나 배웅하면 씅질이 자리가, 끊기거나 나가면 사람 자리가 빈다', async () => {
    const { owner, guest, room, g, setLayout, invite, sit, catTo, o } = await home(sofa, bed);
    catTo('furn_sofa:1');
    await setLayout({ ...sofa, x: 6 }, bed);
    expect(room.state.cat.spot).toBe('');
    catTo('furn_sofa:1');
    await invite(false);
    expect(room.state.cat.spot).toBe('');
    // 씅질이가 없는 동안의 상호작용이 옛 자리를 되살리지 않는다
    await interact(guest, room, 'pat');
    expect(room.state.cat.spot).toBe('');
    await invite(true);
    expect(room.state.cat).toMatchObject({ ...HOME_DOOR, spot: '' });

    Object.assign(g, { x: 3.5, z: 2.5 });
    Object.assign(o, { x: 3.5, z: 3 });
    await sit(guest, 'furn_bed:0');
    await sit(owner, 'furn_bed:0');
    expect([g.seat, o.seat]).toEqual(['furn_bed:0', '']);
    guest.client.reconnection.enabled = false;
    const token = guest.client.reconnectionToken;
    await guest.client.leave(false);
    await sleep(100);
    expect(g.seat).toBe('');
    await sit(owner, 'furn_bed:0');
    expect(o.seat).toBe('furn_bed:0');
    const back = await colyseus.sdk.reconnect(token);
    await sleep(100);
    expect(g.seat).toBe('');
    await owner.client.leave();
    await sleep(100);
    back.send('seat', { seat: 'furn_bed:0' });
    await room.waitForMessage('seat');
    expect(g.seat).toBe('furn_bed:0');
  });
});
