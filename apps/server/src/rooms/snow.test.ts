import { defineServer } from '@colyseus/core';
import type { Room as ClientRoom } from '@colyseus/sdk';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import {
  aimSnowball,
  flightEnd,
  isWarm,
  JUMP_MS,
  jumpHeight,
  mapSeats,
  SNOWMAN_KEEP_CLEAR_M,
  snowObstacles,
  throwPath,
  walkSpeed,
} from '@psv/game-core';
import {
  createProgress,
  DEFAULT_OUTFIT,
  FRIEND_CAPACITY,
  groundHeight,
  isWalkable,
  MAPS,
  ROLL_GROWTH_PER_M,
  ROLL_MIN_RADIUS,
  ROOM_CLOSE_EVENT_ENDED,
  SNOW_FREEZE_MS,
  SNOW_HIT_WINDOW_MS,
  SNOW_IMMUNE_MS,
  SNOWMAN_MIN_RADIUS,
  SNOWMEN_MAX,
  surfaceAt,
  unpackSnow,
  VILLAGE_ROOM,
  XMAS_ENDS_AT,
  type JoinOptions,
  type ServerMessages,
  type SurfaceKind,
  type Vec2,
} from '@psv/shared';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { getDb, type Db } from '../db/database';
import { putPlayerProgress } from '../db/players';
import { moveSnowmen, saveVillageSnowmen, villageSnowmen } from '../db/snowmen';
import { claimHouse, villageHouses } from '../db/houses';
import { createVillage, getVillage, saveVillageProgress } from '../db/villages';
import { EVENT_CLOSE_MS } from './eventClock';
import { SnowmanState, type PlayerState, type RoomState } from './state';
import {
  defineVillageRoom,
  notifyPlayerMerged,
  syncResident,
  type VillageRoom,
} from './VillageRoom';

const FAR_FUTURE = Date.UTC(2100, 0, 1);
let db: Db;
let colyseus: ColyseusTestServer;
const event = { endsAt: FAR_FUTURE };

beforeAll(async () => {
  db = getDb(':memory:');
  colyseus = await boot(
    defineServer({
      rooms: { [VILLAGE_ROOM]: defineVillageRoom(db, undefined, event) },
      greet: false,
      gracefullyShutdown: false,
    }),
  );
});
afterEach(async () => {
  event.endsAt = FAR_FUTURE;
  await colyseus.cleanup();
});
afterAll(async () => {
  await colyseus.shutdown();
  db.close();
});

type Client = ClientRoom<VillageRoom, RoomState>;
interface Joined {
  client: Client;
  room: VillageRoom;
  me: PlayerState;
  thrown: ServerMessages['snowThrown'][];
  hits: ServerMessages['snowHit'][];
  positions: ServerMessages['position'][];
  ended: unknown[];
  rejected: string[];
}

const map = MAPS.xmas;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let seq = 0;
const options = (patch: Partial<JoinOptions> = {}): JoinOptions => ({
  kind: 'public',
  map: 'xmas',
  playerId: `snow-secret-${++seq}`,
  nickname: `눈${seq}`,
  gender: 'female',
  outfit: { ...DEFAULT_OUTFIT },
  level: 1,
  ...patch,
});

async function join(patch: Partial<JoinOptions> = {}): Promise<Joined> {
  const client = (await colyseus.sdk.joinOrCreate(VILLAGE_ROOM, options(patch))) as Client;
  const lists = { thrown: [], hits: [], positions: [], ended: [], rejected: [] } as Pick<
    Joined,
    'thrown' | 'hits' | 'positions' | 'ended' | 'rejected'
  >;
  client.onMessage('*', (type: string | number, message: never) => {
    const snow = unpackSnow(type, message);
    if (snow?.type === 'snowThrown') lists.thrown.push(snow.message);
    if (snow?.type === 'snowHit') lists.hits.push(snow.message);
    if (type === 'position') lists.positions.push(message);
    if (type === 'eventEnded') lists.ended.push(message);
    if (type === 'dropRejected')
      lists.rejected.push((message as ServerMessages['dropRejected']).reason);
  });
  await client.waitForInitialState();
  const room = colyseus.getRoomById(client.roomId) as unknown as VillageRoom;
  return { client, room, me: room.state.players.get(client.sessionId)!, ...lists };
}

const joinError = (patch: Partial<JoinOptions>) =>
  colyseus.sdk.joinOrCreate(VILLAGE_ROOM, options(patch)).then(
    () => 'joined',
    (e: Error) => e.message,
  );

/** 걸어갈 수 있고 바로 앞이 막혀 던져도 손을 떠나지 못하는 곳 */
function againstWall(): Vec2 & { ry: number } {
  const obstacles = snowObstacles(map);
  for (let z = 1.9; z < map.depthCells; z++)
    for (let x = 1.9; x < map.widthCells; x++)
      for (const ry of [0, Math.PI / 2]) {
        const at = { x, z };
        const path = throwPath({ ...at, y: groundHeight(map, at) }, ry, 0);
        if (isWalkable(map, at) && !isWarm(map, at) && flightEnd(map, obstacles, at, path).t === 0)
          return { ...at, ry };
      }
  throw new Error('막힌 곳이 없다');
}

/** 방의 시계를 손으로 돌린다 */
function handClock(room: VillageRoom) {
  room.autoTick = false;
  let now = Date.now();
  room.now = () => now;
  return {
    skip(ms: number) {
      now += ms;
      room.snow!.tick();
    },
    set(ms: number) {
      now = ms;
    },
  };
}
type Clock = ReturnType<typeof handClock>;

/** 메시지 하나가 처리될 때까지. 빈도 제한에 안 걸리게 시계를 1초 보낸다 */
async function send(j: Joined, clock: Clock, type: string, message?: unknown): Promise<void> {
  clock.skip(1000);
  j.client.send(type, message);
  await j.room.waitForMessage(type);
}

/** 사방 half칸이 비고 따뜻하지 않고 포털·스폰에서 떨어진 곳들 */
function openFields(half: number): Vec2[] {
  const found: Vec2[] = [];
  const keep = [map.spawn, ...map.portals.map((p) => p.at)];
  for (let cz = half; cz < map.depthCells - half; cz++)
    for (let cx = half; cx < map.widthCells - half; cx++) {
      const at = { x: cx + 0.5, z: cz + 0.5 };
      const rows = map.blocked.slice(cz - half, cz + half + 1);
      const open = rows.every((r) => !r.slice(cx - half, cx + half + 1).includes('#'));
      const near = (p: Vec2, d: number) => Math.hypot(p.x - at.x, p.z - at.z) < d;
      if (!open || keep.some((p) => near(p, SNOWMAN_KEEP_CLEAR_M + half + 2))) continue;
      if (map.snow!.warm.some((w) => near(w.at, w.radius + half + 1))) continue;
      if (found.every((p) => !near(p, 2 * half + 1))) found.push(at);
    }
  return found;
}
const FIELD = openFields(4)[0]!;
const place = (p: PlayerState, at: Vec2, ry = 0) => Object.assign(p, { ...at, ry });
const south = (at: Vec2, d: number) => ({ x: at.x, z: at.z + d });

/** 따뜻한 자리의 테두리에서 gap만큼 바깥과 안쪽. ry는 안쪽을 보는 방향 */
function warmEdge(gap: number): { out: Vec2; in: Vec2; ry: number } {
  const { at, radius } = map.snow!.warm[0]!;
  const open = (p: Vec2) => isWalkable(map, p);
  for (let i = 0; i < 72; i++) {
    const ry = (i * Math.PI) / 36;
    const ring = (r: number) => ({ x: at.x - Math.sin(ry) * r, z: at.z - Math.cos(ry) * r });
    const edge = { out: ring(radius + gap), in: ring(radius - gap), ry };
    if (open(edge.out) && open(edge.in) && open(ring(radius))) return edge;
  }
  throw new Error('따뜻한 자리로 걸어 들어갈 길이 없다');
}

/** a가 남쪽 3m의 b를 한 번 맞힌다 */
async function hit(a: Joined, clock: Clock): Promise<void> {
  await send(a, clock, 'throwSnow', { ry: 0, lift: 0 });
  clock.skip(400);
}

describe('친구 마을의 크리스마스 맵', () => {
  const village = () => createVillage(db, 'owner', Date.now(), Math.random);

  test('같은 코드의 친구끼리만 한 방에서 만나고, 다른 마을·공개 채널과 섞이지 않는다', async () => {
    const [mine, other] = [village(), village()];
    const a = await join({ kind: 'friend', code: mine });
    const b = await join({ kind: 'friend', code: mine.toLowerCase() });
    const stranger = await join({ kind: 'friend', code: other });
    const passerby = await join();
    expect(b.client.roomId).toBe(a.client.roomId);
    expect(new Set([a, stranger, passerby].map((j) => j.client.roomId)).size).toBe(3);
    expect(a.room.state.players.size).toBe(2);
    // 친구 마을 규칙대로 자유 채팅이 친구에게만 닿는다
    const heard: string[] = [];
    b.client.onMessage('chat', (m: ServerMessages['chat']) => heard.push(m.text));
    stranger.client.onMessage('chat', () => heard.push('다른 마을'));
    passerby.client.onMessage('chat', () => heard.push('공개 채널'));
    a.client.send('chat', { text: '트리 앞에서 만나' });
    await vi.waitFor(() => expect(heard).toEqual(['트리 앞에서 만나']));
    passerby.client.send('chat', { text: '공개 채널에서는 못 보내요' });
    await passerby.room.waitForMessage('chat');
    await sleep(100);
    expect(heard).toHaveLength(1);
  });

  test('없는 코드는 거절하고, 정원이 차면 방을 더 만들지 않는다', async () => {
    expect(await joinError({ kind: 'friend', code: 'ZZZZZZ' })).toBe('NO_VILLAGE');
    const code = village();
    const rooms = new Set<string>();
    for (let i = 0; i < FRIEND_CAPACITY; i++)
      rooms.add((await join({ kind: 'friend', code })).client.roomId);
    expect(rooms.size).toBe(1);
    expect(await joinError({ kind: 'friend', code })).toBe('VILLAGE_FULL');
    // 박승마을은 정원을 따로 센다
    expect(await joinError({ kind: 'friend', code, map: 'parkseung' })).toBe('joined');
  });

  test('다녀와도 마을의 장식·집·가구는 그대로이고, 눈사람은 크리스마스 맵에만 있다', async () => {
    const code = village();
    saveVillageProgress(db, code, { plays: 4, revealedAt: null });
    claimHouse(db, code, 'owner', 2, 1);
    putPlayerProgress(db, createProgress('owner', '주인', 'female', 1));
    const me = { kind: 'friend', code, playerId: 'owner', nickname: '주인' } as const;
    const saved = () => ({
      village: getVillage(db, code),
      houses: villageHouses(db, code),
      players: db.prepare('SELECT * FROM players').all(),
    });
    const shown = ({ room: { state } }: Joined) => ({
      decorations: [...state.decorations],
      residents: [...state.residents.values()].map((r) => r.toJSON()),
      revealed: state.revealed,
    });
    const friend = await join({ kind: 'friend', code, map: 'parkseung' });
    const before = { saved: saved(), shown: shown(friend) };
    expect(before.shown.decorations).toHaveLength(4);

    const a = await join(me);
    const clock = handClock(a.room);
    place(a.me, FIELD);
    a.me.roll = 0.5;
    await send(a, clock, 'dropSnow');
    // 마을 맵의 일은 크리스마스 맵에서 보내도 아무것도 바꾸지 않는다
    await send(a, clock, 'claimHouse', { house: 5 });
    await send(a, clock, 'homeLayout', { layout: [] });
    await a.client.leave();
    await vi.waitFor(() => expect(villageSnowmen(db, code)).toHaveLength(1));
    expect(saved()).toEqual(before.saved);
    expect(shown(friend)).toEqual(before.shown);

    const back = await join({ ...me, map: 'parkseung' });
    expect(back.client.roomId).toBe(friend.client.roomId);
    expect(back.room.state.snowmen.size).toBe(0);
    // 마을 맵이 닫혀도 눈사람 저장은 그대로다
    await back.room.disconnect();
    expect(villageSnowmen(db, code)).toHaveLength(1);
    expect((await join(me)).room.state.snowmen.size).toBe(1);
  });
});

describe('이벤트 기간', () => {
  test('끝난 뒤에는 공개·친구 마을 모두 EVENT_ENDED, 다른 맵은 그대로', async () => {
    const code = createVillage(db, 'owner', Date.now(), Math.random);
    // 친구 마을은 반전 전에도 들어간다
    expect((await join({ kind: 'friend', code })).room.state.channelLabel).toBe(
      `크리스마스 마을 · ${code}`,
    );
    event.endsAt = Date.now() - 1;
    expect(await joinError({})).toBe('EVENT_ENDED');
    expect(await joinError({ kind: 'friend', code })).toBe('EVENT_ENDED');
    expect(await joinError({ map: 'parkseung' })).toBe('joined');
  });

  test('열린 방은 끝나는 순간 알리고, 10초 뒤 남은 연결을 닫는다', async () => {
    event.endsAt = XMAS_ENDS_AT + 40 * 86_400_000;
    // 시작할 때 이미 지난 이벤트로 입장이 막히지 않게 실제 시각보다 뒤인지 본다
    expect(event.endsAt).toBeGreaterThan(Date.now());
    const a = await join();
    const gone = await join();
    const clock = handClock(a.room);
    clock.set(event.endsAt - 1);
    await sleep(1100);
    expect(a.ended).toHaveLength(0);

    gone.client.reconnection.enabled = false;
    await gone.client.leave(false);
    await vi.waitFor(() => expect(a.room.reconnecting).toBe(1));
    const closed = vi.fn();
    a.client.onLeave(closed);
    clock.set(event.endsAt);
    await vi.waitFor(() => expect(a.ended).toHaveLength(1), 2000);
    // 재접속을 기다리던 자리는 바로 정리한다
    expect(a.room.reconnecting).toBe(0);
    expect(a.room.members.size).toBe(1);

    clock.set(event.endsAt + EVENT_CLOSE_MS - 1);
    await sleep(1100);
    expect(closed).not.toHaveBeenCalled();
    clock.set(event.endsAt + EVENT_CLOSE_MS);
    await vi.waitFor(() => expect(closed).toHaveBeenCalled(), 2000);
    expect(closed.mock.calls[0]?.[0]).toBe(ROOM_CLOSE_EVENT_ENDED);
    expect(a.ended).toHaveLength(1);
    expect(a.room.members.size).toBe(0);
  });
});

describe('눈싸움', () => {
  async function duel() {
    const a = await join();
    const b = await join();
    const clock = handClock(a.room);
    place(a.me, FIELD);
    place(b.me, south(FIELD, 3));
    return { a, b, clock };
  }

  test('3번 맞으면 얼고, 그동안 못 움직이고 못 던지고 못 굴린다. 풀리면 잠시 맞지 않는다', async () => {
    const { a, b, clock } = await duel();
    await send(b, clock, 'rollSnow');
    expect(b.me.roll).toBeGreaterThan(0);
    await hit(a, clock);
    expect([b.me.snowed, b.me.frozen, a.me.snowHits]).toEqual([1, false, 1]);
    await hit(a, clock);
    expect(b.me.roll).toBeGreaterThan(0);
    await hit(a, clock);
    expect([b.me.snowed, b.me.frozen, b.me.roll, a.me.snowHits]).toEqual([3, true, 0, 3]);
    await vi.waitFor(() => expect(b.hits).toHaveLength(3));
    const id = b.client.sessionId;
    expect(b.hits.map((h) => [h.target, h.froze])).toEqual([
      [id, false],
      [id, false],
      [id, true],
    ]);
    expect(b.thrown[0]).toMatchObject({ from: a.client.sessionId, x: FIELD.x });

    const before = { x: b.me.x, z: b.me.z, ry: b.me.ry };
    b.client.send('move', { x: before.x + 0.1, z: before.z, ry: 1 });
    b.client.send('rollSnow');
    b.client.send('throwSnow', { ry: 0, lift: 0 });
    await b.room.waitForMessage('throwSnow');
    await vi.waitFor(() => expect(b.positions).toHaveLength(1));
    expect(b.positions[0]).toEqual(before);
    expect({ x: b.me.x, z: b.me.z, ry: b.me.ry }).toEqual(before);
    expect(b.me.roll).toBe(0);
    expect(a.thrown).toHaveLength(3);

    clock.skip(SNOW_FREEZE_MS);
    expect([b.me.snowed, b.me.frozen]).toEqual([0, false]);
    await hit(a, clock);
    expect([b.me.snowed, a.me.snowHits]).toEqual([0, 3]);
    await vi.waitFor(() => expect(a.hits).toHaveLength(4));
    expect(a.hits[3]).toMatchObject({ target: id, froze: false });
    clock.skip(SNOW_IMMUNE_MS);
    await hit(a, clock);
    expect(b.me.snowed).toBe(1);
    clock.skip(SNOW_HIT_WINDOW_MS);
    expect(b.me.snowed).toBe(0);
  });

  /** 가슴을 겨눈 눈덩이가 뛴 사람을 맞히는지. d = 거리, before = 닿기 몇 ms 전에 뛰었는지(null이면 서 있다) */
  async function dodger() {
    const { a, b, clock } = await duel();
    // 14m 앞까지 막힌 것이 없는 곳
    const obstacles = snowObstacles(map);
    const shotAt = (at: Vec2, ry: number, d: number) => {
      const target = { x: at.x + Math.sin(ry) * d, z: at.z + Math.cos(ry) * d, y: 0, vx: 0, vz: 0 };
      const { lift } = aimSnowball({ ...at, y: 0 }, ry, [target], () => true);
      const path = throwPath({ ...at, y: 0 }, ry, lift);
      return { target, lift, sec: (d - 0.9) / Math.hypot(path.vx, path.vz), path };
    };
    const lane = Array.from({ length: map.widthCells * map.depthCells * 8 }, (_, i) => ({
      at: { x: ((i >> 3) % map.widthCells) + 0.5, z: Math.floor((i >> 3) / map.widthCells) + 0.5 },
      ry: ((i % 8) * Math.PI) / 4,
    })).find(({ at, ry }) => {
      if (!isWalkable(map, at) || isWarm(map, at)) return false;
      return [6, 14].every((d) => {
        const { target, path, sec } = shotAt(at, ry, d);
        const clear = isWalkable(map, target) && !isWarm(map, target);
        return clear && flightEnd(map, obstacles, at, path).t > sec + 0.07;
      });
    })!;
    const member = b.room.members.get(b.client.sessionId)!;
    return (d: number, before: number | null, hopping = false, up = 0) => {
      const { target, lift, sec } = shotAt(lane.at, lane.ry, d);
      place(a.me, lane.at);
      place(b.me, { x: target.x, z: target.z });
      const t0 = a.room.now();
      member.jumpedAt = before === null ? 0 : t0 + sec * 1000 - before;
      member.hopping = hopping;
      const hits = a.me.snowHits;
      a.room.snow!.throwSnow(a.client.sessionId, a.me, lane.ry, lift + up);
      // 서버는 50ms마다 본다. 틱이 어긋난 때를 고르게 섞는다
      clock.skip(((before ?? 0) * 7) % 50);
      for (let i = 0; i < 40; i++) {
        const { jumpedAt } = member;
        // 쉬지 않고 뛰는 사람
        if (hopping && a.room.now() - jumpedAt >= JUMP_MS) member.jumpedAt = jumpedAt + JUMP_MS;
        clock.skip(50);
      }
      const hit = a.me.snowHits > hits;
      a.room.snow!.dry(b.client.sessionId);
      clock.skip(SNOW_FREEZE_MS + SNOW_IMMUNE_MS);
      return hit;
    };
  }

  test('뛰어서 발밑으로 흘려보낼 수 있는 시간이 0.2~0.45초고, 높이 던진 것은 뛰어도 맞는다', async () => {
    const hits = await dodger();
    for (const d of [6, 14]) {
      expect(hits(d, null)).toBe(true);
      const dodged: number[] = [];
      for (let before = -100; before <= 700; before += 10)
        if (!hits(d, before)) dodged.push(before);
      expect(dodged.length * 10).toBeGreaterThanOrEqual(200);
      expect(dodged.length * 10).toBeLessThanOrEqual(450);
      // 뛰자마자나 내려온 뒤에는 맞는다
      expect(hits(d, 0)).toBe(true);
      expect(hits(d, JUMP_MS)).toBe(true);
    }
    // 머리 위로 뛴 높이까지 몸이다
    expect(hits(6, 300, false, 0.2)).toBe(true);
    expect(hits(6, null, false, 0.2)).toBe(false);
  });

  test('쉬지 않고 뛰어도 던진 것의 절반은 맞는다', async () => {
    const hits = await dodger();
    for (const d of [6, 14]) {
      const phases = Array.from({ length: 60 }, (_, i) => i * 10);
      const rate = phases.filter((ms) => hits(d, ms, true)).length / phases.length;
      expect(rate).toBeGreaterThan(0.5);
    }
  });

  test('뛰면서 던지면 손 높이만큼 높은 데서 나가고, 이어 뛰면 이어 뛴 것으로 센다', async () => {
    const { a, clock } = await duel();
    const member = a.room.members.get(a.client.sessionId)!;
    await send(a, clock, 'jump');
    expect(member.hopping).toBe(false);
    clock.skip(200);
    a.room.snow!.throwSnow(a.client.sessionId, a.me, 0, 0);
    await vi.waitFor(() => expect(a.thrown).toHaveLength(1));
    const ground = throwPath({ ...FIELD, y: groundHeight(map, FIELD) }, 0, 0).y;
    expect(a.thrown[0]!.y).toBeCloseTo(ground + jumpHeight(200), 2);
    clock.skip(JUMP_MS - 200);
    a.client.send('jump');
    await a.room.waitForMessage('jump');
    expect(member.hopping).toBe(true);
    await send(a, clock, 'jump');
    expect(member.hopping).toBe(false);
  });

  test('언 동안에는 씅질이를 만지거나 데려갈 수 없고, 눈사람도 간식도 만질 수 없다', async () => {
    const a = await join({ level: 7 });
    const clock = handClock(a.room);
    const answers: ServerMessages['interactResult'][] = [];
    a.client.onMessage('interactResult', (m: ServerMessages['interactResult']) => answers.push(m));
    const grants = vi.fn();
    a.client.onMessage('affinityGrant', grants);
    const cat = a.room.cat.brain;
    place(a.me, cat.pos);
    const snowman = new SnowmanState();
    Object.assign(snowman, { id: 'mine', ...south(cat.pos, 1) });
    snowman.balls.push(0.5, 0.4);
    a.room.state.snowmen.set(snowman.id, snowman);
    a.me.treat = 'cocoa';
    a.me.treatLevel = 3;
    const pats = vi.spyOn(cat, 'patResult');

    a.me.frozen = true;
    const kinds = ['pat', 'giveBugeo', 'lapSit'] as const;
    for (const interaction of kinds) await send(a, clock, 'interact', { interaction });
    for (const kind of ['hold', 'walk']) await send(a, clock, 'requestExclusive', { kind });
    await send(a, clock, 'patResult', { taps: 10, windowMs: 1000 });
    a.room.tickCat();
    await vi.waitFor(() => expect(answers).toHaveLength(5));
    expect(answers.every((r) => !r.ok && r.reason === 'busy')).toBe(true);
    expect(pats).not.toHaveBeenCalled();
    expect(a.me.exclusive).toBe('');
    const look = { face: 'cat', hat: '', scarf: '', arms: '' };
    await send(a, clock, 'decorateSnowman', { id: 'mine', look });
    expect(snowman.face).toBe('');
    await send(a, clock, 'eatTreat');
    expect(a.me.treatLevel).toBe(3);

    a.me.frozen = false;
    await send(a, clock, 'decorateSnowman', { id: 'mine', look });
    expect(snowman.face).toBe('cat');
  });

  test('안기를 신청하고 답을 기다리다 얼면 신청이 거절된다', async () => {
    const { a, b, clock } = await duel();
    b.me.level = 7;
    const answers: ServerMessages['interactResult'][] = [];
    b.client.onMessage('interactResult', (m: ServerMessages['interactResult']) => answers.push(m));
    await hit(a, clock);
    await hit(a, clock);
    // 씅질이 자리는 날마다 달라 소품 옆일 수 있다. 막히지 않은 쪽에서 던진다
    const cat = b.room.cat.brain.pos;
    const from = (ry: number) => ({ x: cat.x - Math.sin(ry) * 1.2, z: cat.z - Math.cos(ry) * 1.2 });
    const clear = (ry: number) => {
      const path = throwPath({ ...from(ry), y: groundHeight(map, from(ry)) }, ry, 0);
      return (
        isWalkable(map, from(ry)) && flightEnd(map, snowObstacles(map), from(ry), path).t > 0.3
      );
    };
    const ry = Array.from({ length: 16 }, (_, i) => (i * Math.PI) / 8).find(clear)!;
    place(a.me, from(ry));
    place(b.me, cat);
    await send(b, clock, 'requestExclusive', { kind: 'hold' });
    b.room.snow!.throwSnow(a.client.sessionId, a.me, ry, 0);
    clock.skip(400);
    expect(b.me.frozen).toBe(true);
    b.room.tickCat();
    expect(b.me.exclusive).toBe('');
    await vi.waitFor(() =>
      expect(answers).toEqual([{ interaction: 'hold', ok: false, reason: 'busy' }]),
    );
  });

  test('앉은 사람·씅질이를 데린 사람·따뜻한 자리의 사람은 맞아도 쌓이지 않고 던지지도 못한다', async () => {
    const { a, b, clock } = await duel();
    const nothing = async () => {
      const n = a.hits.length;
      await hit(a, clock);
      expect([b.me.snowed, a.me.snowHits]).toEqual([0, 0]);
      await vi.waitFor(() => expect(a.hits).toHaveLength(n + 1));
      expect(a.hits.at(-1)?.target).toBe(b.client.sessionId);
      const thrown = a.thrown.length;
      await send(b, clock, 'throwSnow', { ry: 0, lift: 0 });
      await send(b, clock, 'rollSnow');
      await sleep(30);
      expect(a.thrown.length).toBe(thrown);
      expect(b.me.roll).toBe(0);
    };
    b.me.exclusive = 'hold';
    await nothing();
    b.me.exclusive = '';
    Object.assign(b.room.state.cat, { targetId: b.client.sessionId, state: 'lapSit' });
    await nothing();
    Object.assign(b.room.state.cat, { targetId: '', state: 'idle' });

    const edge = warmEdge(1);
    place(a.me, edge.out);
    place(b.me, edge.in);
    await send(b, clock, 'throwSnow', { ry: 0, lift: 0 });
    await send(a, clock, 'throwSnow', { ry: edge.ry, lift: 0 });
    clock.skip(400);
    await vi.waitFor(() => expect(a.hits).toHaveLength(3));
    expect(a.hits[2]?.target).toBe(b.client.sessionId);
    expect([b.me.snowed, a.me.snowHits]).toEqual([0, 0]);
    expect(a.thrown.every((t) => t.from === a.client.sessionId)).toBe(true);
  });

  test('앉으면 굴리던 덩이를 놓치고, 앉은 채로는 맞아도 쌓이지 않고 던지지 못한다. 언 채로는 못 앉는다', async () => {
    const { a, b, clock } = await duel();
    const seat = mapSeats(map).find((s) => !isWarm(map, s))!;
    const front = (d: number) => ({
      x: seat.x + Math.sin(seat.ry) * d,
      z: seat.z + Math.cos(seat.ry) * d,
    });
    place(b.me, front(1.2));
    b.me.frozen = true;
    await send(b, clock, 'seat', { seat: seat.key });
    expect(b.me.seat).toBe('');
    b.me.frozen = false;
    b.me.roll = 0.4;
    await send(b, clock, 'seat', { seat: seat.key });
    expect([b.me.seat, b.me.roll]).toEqual([seat.key, 0]);

    place(a.me, front(3));
    await send(b, clock, 'throwSnow', { ry: 0, lift: 0 });
    await send(a, clock, 'throwSnow', { ry: seat.ry - Math.PI, lift: 0 });
    clock.skip(400);
    await vi.waitFor(() => expect(a.hits).toHaveLength(1));
    expect(a.hits[0]?.target).toBe(b.client.sessionId);
    expect([b.me.snowed, a.me.snowHits, a.thrown.length]).toEqual([0, 0, 1]);
  });

  test('따뜻한 자리에 걸어 들어가면 몸의 눈이 녹는다', async () => {
    const { a, b, clock } = await duel();
    await hit(a, clock);
    expect(b.me.snowed).toBe(1);
    const edge = warmEdge(0.2);
    place(b.me, edge.out);
    await send(b, clock, 'move', { ...edge.in, ry: 0 });
    expect(b.me.x).toBeCloseTo(edge.in.x, 3);
    expect(b.me.snowed).toBe(0);
  });

  test('빙판에서는 미끄러지는 속도로 계속 달려도 되돌리지 않고, 눈밭에서는 같은 속도를 막는다', async () => {
    const { a, clock } = await duel();
    const run = async (kind: SurfaceKind, speed: number, steps = 45) => {
      // 그 바닥이 한 줄로 이어진 곳을 오간다
      const spot = openFields(2).find((p) =>
        [-2, -1, 0, 1, 2].every((d) => surfaceAt(map, { x: p.x + d, z: p.z }) === kind),
      )!;
      place(a.me, { x: spot.x - 2, z: spot.z });
      a.positions.length = 0;
      clock.skip(1000);
      let [x, way] = [spot.x - 2, 1];
      const stepM = speed * 0.2;
      for (let i = 0; i < steps; i++) {
        if (Math.abs(x + way * stepM - spot.x) > 2) way = -way;
        x += way * stepM;
        clock.skip(200);
        // 1초에 60개를 넘기면 연결이 끊긴다
        await sleep(18);
        a.client.send('move', { x, z: spot.z, ry: 0 });
        await a.room.waitForMessage('move');
      }
      await sleep(50);
      return a.positions.length;
    };
    const top = walkSpeed(false, false, true, true);
    expect(await run('snow', walkSpeed(false, false, false, true) * 1.1)).toBe(0);
    // 두 상한의 차이가 작아 서버가 모아 둔 1초치 여유를 다 쓸 만큼 오래 달린다
    expect(await run('ice', top * 1.24, 90)).toBe(0);
    expect(await run('snow', top * 1.24, 90)).toBeGreaterThan(0);
    expect(await run('ice', top * 1.6)).toBeGreaterThan(0);
  }, 20_000);

  test('눈사람 뒤에 있으면 눈사람이 대신 맞고, 씅질이는 통과한다', async () => {
    const { a, b, clock } = await duel();
    Object.assign(a.room.state.cat, south(FIELD, 1.5));
    await hit(a, clock);
    expect(b.me.snowed).toBe(1);
    const c = await join();
    place(c.me, south(FIELD, 0.8));
    c.me.roll = 0.8;
    c.me.ry = 0;
    await send(c, clock, 'dropSnow');
    expect(a.room.state.snowmen.size).toBe(1);
    place(c.me, south(FIELD, -3));
    clock.skip(SNOW_HIT_WINDOW_MS);
    await hit(a, clock);
    expect(b.me.snowed).toBe(0);
    await vi.waitFor(() => expect(a.hits).toHaveLength(2));
    expect(a.hits[1]).toMatchObject({ target: '', froze: false });
  });

  test('공도 녹을 눈도 없으면 타이머가 돌지 않고, 던지면 저절로 돌다 멈춘다', async () => {
    const a = await join();
    place(a.me, FIELD);
    expect(a.room.snow!.awake).toBe(false);
    a.client.send('throwSnow', { ry: 0, lift: 0 });
    await a.room.waitForMessage('throwSnow');
    expect(a.room.snow!.awake).toBe(true);
    await vi.waitFor(() => expect(a.room.snow!.awake).toBe(false), 1500);
    // 땅에 떨어진 것은 화면이 스스로 터뜨린다
    expect([a.thrown.length, a.hits.length]).toEqual([1, 0]);
  });

  test('벽에 붙어 던져 손을 떠나지 못한 눈덩이는 터졌다고 알린다', async () => {
    const a = await join();
    const wall = againstWall();
    place(a.me, wall);
    a.client.send('throwSnow', { ry: wall.ry, lift: 0 });
    await vi.waitFor(() => expect(a.hits).toHaveLength(1), 1500);
    expect(a.hits[0]).toMatchObject({ id: a.thrown[0]!.id, target: '', froze: false });
  });

  test('쉬지 않고 던지는 사람이 있어도 틱이 밀리지 않는다', async () => {
    const room = (await join()).room;
    const crowd = await Promise.all(Array.from({ length: 8 }, () => join()));
    for (const c of crowd) place(c.me, FIELD);
    const watcher = crowd[0]!;
    const until = Date.now() + 1500;
    for (let i = 0; Date.now() < until; i++) {
      room.snow!.throwSnow(crowd[i % 8]!.client.sessionId, crowd[i % 8]!.me, 0, 0);
      await sleep(15);
    }
    expect(watcher.hits.length).toBeGreaterThan(20);
  });

  test('틀린 값·너무 잦은 던지기·눈이 없는 맵의 메시지는 버린다', async () => {
    const { a, clock } = await duel();
    clock.skip(5000);
    for (const bad of [null, {}, { ry: 1e9, lift: 0 }, { ry: 0, lift: 2 }, { ry: 'x', lift: 0 }])
      a.client.send('throwSnow', bad);
    a.client.send('decorateSnowman', { id: 'x'.repeat(99), look: {} });
    a.client.send('removeSnowman', { id: '__proto__' });
    a.client.send('dropSnow');
    for (let i = 0; i < 6; i++) a.client.send('throwSnow', { ry: 0, lift: 0 });
    await sleep(150);
    expect(a.thrown).toHaveLength(3);
    expect(a.room.state.snowmen.size).toBe(0);

    const p = await join({ map: 'parkseung' });
    for (const type of ['rollSnow', 'dropSnow']) p.client.send(type);
    p.client.send('throwSnow', { ry: 0, lift: 0 });
    await p.room.waitForMessage('throwSnow');
    await sleep(50);
    expect(p.room.snow).toBeNull();
    expect(p.me.roll).toBe(0);
    expect(p.thrown).toHaveLength(0);
  });
});

describe('눈사람', () => {
  test('서버가 받아들인 걸음만큼만 커지고, 굴리는 동안 느리다', async () => {
    const a = await join();
    const clock = handClock(a.room);
    place(a.me, FIELD);
    await send(a, clock, 'rollSnow');
    expect(a.me.roll).toBe(ROLL_MIN_RADIUS);
    await send(a, clock, 'move', { ...south(FIELD, 3), ry: 0 });
    const grown = ROLL_MIN_RADIUS + 3 * ROLL_GROWTH_PER_M;
    expect(a.me.roll).toBeCloseTo(grown, 5);
    // 보통 속도로는 되지만 굴리기 속도(× 0.7)로는 안 되는 거리
    place(a.me, south(FIELD, -3));
    await send(a, clock, 'move', { ...south(FIELD, 3), ry: 0 });
    expect(a.me.z).toBeCloseTo(FIELD.z - 3, 3);
    await send(a, clock, 'rollSnow');
    expect(a.me.roll).toBeCloseTo(grown, 5);

    // 추격이 시작되면 굴리던 덩이는 사라지고, 쫓기는 동안은 다시 굴리지 못한다
    Object.assign(a.me, a.room.cat.brain.pos);
    vi.spyOn(a.room.cat.brain, 'react').mockReturnValue({
      events: [{ type: 'chaseStart', playerId: a.client.sessionId }],
      accepted: true,
    });
    await send(a, clock, 'interact', { interaction: 'pat' });
    expect([a.me.chased, a.me.roll]).toEqual([true, 0]);
    await send(a, clock, 'rollSnow');
    expect(a.me.roll).toBe(0);
  });

  test('크기는 눈에 띄게 커졌을 때만 상태에 쓰고, 놓을 때는 걸은 만큼 다 친다', async () => {
    const a = await join();
    const clock = handClock(a.room);
    place(a.me, south(FIELD, -3));
    await send(a, clock, 'rollSnow');
    const sizes = new Set<number>();
    // 폰이 보내는 간격만큼씩 0.2m
    for (let i = 1; i <= 24; i++) {
      await send(a, clock, 'move', { ...south(FIELD, -3 + i * 0.2), ry: 0 });
      sizes.add(a.me.roll);
    }
    const grown = ROLL_MIN_RADIUS + 24 * 0.2 * ROLL_GROWTH_PER_M;
    expect(sizes.size).toBeLessThanOrEqual(7);
    expect(grown - a.me.roll).toBeLessThan(0.02);
    await send(a, clock, 'dropSnow');
    expect([...a.room.state.snowmen.values()][0]!.balls[0]).toBeCloseTo(grown, 3);
    // 남은 걸음이 다음 덩이로 넘어가지 않는다
    await send(a, clock, 'rollSnow');
    expect(a.me.roll).toBe(ROLL_MIN_RADIUS);
  });

  test('여럿이 쌓고, 누구나 꾸미고, 처음 세운 사람만 치운다. 원본 playerId는 상태에 없다', async () => {
    const a = await join({ nickname: '하나' });
    const b = await join({ nickname: '두리' });
    const c = await join({ nickname: '세찌' });
    const clock = handClock(a.room);
    for (const j of [a, b, c]) place(j.me, FIELD);
    const look = { face: 'cat', hat: 'santa', scarf: '', arms: 'twig' };
    const drop = async (j: Joined, r: number) => {
      j.me.roll = r;
      await send(j, clock, 'dropSnow');
      expect(j.me.roll).toBe(0);
    };
    const { snowmen } = a.room.state;
    await drop(a, 0.6);
    const s = [...snowmen.values()][0]!;
    await send(c, clock, 'decorateSnowman', { id: s.id, look });
    expect(s.face).toBe('');
    await drop(b, 0.8);
    await drop(a, 0.3);
    expect(snowmen.size).toBe(1);
    expect([...s.balls].map((r) => Number(r.toFixed(3)))).toEqual([0.6, 0.51, 0.3]);
    expect([...s.builders]).toEqual(['하나', '두리']);
    expect([...s.owners]).toEqual([a.client.sessionId]);
    // 앞면은 만든 사람을 본다
    expect(Math.abs(s.ry)).toBeCloseTo(Math.PI, 3);

    await send(c, clock, 'decorateSnowman', { id: s.id, look });
    expect(s).toMatchObject(look);
    await send(c, clock, 'decorateSnowman', { id: s.id, look: { ...look, hat: 'bomb' } });
    expect(s.hat).toBe('santa');
    expect(JSON.stringify(a.room.state.toJSON())).not.toContain('snow-secret');

    // 쌓은 사람도 치우지는 못한다: 남의 것에 덩이를 얹고 바로 지울 수 있다
    for (const j of [b, c]) await send(j, clock, 'removeSnowman', { id: s.id });
    expect(snowmen.size).toBe(1);
    place(a.me, south(FIELD, -4));
    await send(a, clock, 'removeSnowman', { id: s.id });
    expect(snowmen.size).toBe(1);
    place(a.me, FIELD);
    await send(a, clock, 'removeSnowman', { id: s.id });
    expect(snowmen.size).toBe(0);
  });

  test('저장했다 다시 열어도 처음 세운 사람만 치운다', async () => {
    const code = createVillage(db, 'owner', Date.now(), Math.random);
    const founder = { kind: 'friend', code, playerId: 'z-founder' } as const;
    const stacker = { kind: 'friend', code, playerId: 'a-stacker' } as const;
    const first = [await join(founder), await join(stacker)];
    const before = handClock(first[0]!.room);
    for (const j of first) {
      place(j.me, FIELD);
      j.me.roll = 0.5;
      await send(j, before, 'dropSnow');
    }
    await first[0]!.room.disconnect();
    expect(villageSnowmen(db, code)[0]?.makers.map((m) => m.playerId)).toEqual([
      'z-founder',
      'a-stacker',
    ]);

    const b = await join(stacker);
    const clock = handClock(b.room);
    const { snowmen } = b.room.state;
    const [s] = [...snowmen.values()];
    expect([...s!.owners]).toEqual([]);
    place(b.me, FIELD);
    await send(b, clock, 'removeSnowman', { id: s!.id });
    expect(snowmen.size).toBe(1);
    const a = await join(founder);
    expect([...s!.owners]).toEqual([a.client.sessionId]);
    place(a.me, FIELD);
    await send(a, clock, 'removeSnowman', { id: s!.id });
    expect(snowmen.size).toBe(0);
  });

  test('놓을 곳이 없으면 계속 굴린다', async () => {
    const a = await join();
    const clock = handClock(a.room);
    // 막힌 칸에 갇힌 셈이라 어디로도 손이 닿지 않는다
    place(a.me, { x: 0.5, z: 0.5 });
    a.me.roll = 0.3;
    await send(a, clock, 'dropSnow');
    expect(a.me.roll).toBe(0.3);
    // 작은 덩이를 없애 달라는 표시가 있어도 큰 덩이는 지우지 않는다
    await send(a, clock, 'dropSnow', { discard: true });
    expect(a.me.roll).toBe(0.3);
    expect(a.room.state.snowmen.size).toBe(0);
    await vi.waitFor(() => expect(a.rejected).toEqual(['NO_SPOT', 'NO_SPOT']));
  });

  /** 서로 겹치지 않는 자리에 눈사람을 채운다 */
  function fill(room: VillageRoom, tiers: readonly number[]): string[] {
    const spots = openFields(1);
    return tiers.map((tier, i) => {
      const snowman = new SnowmanState();
      Object.assign(snowman, { id: `old${i}`, ...spots[i]! });
      snowman.balls.push(...[0.5, 0.4, 0.3].slice(0, tier));
      room.state.snowmen.set(snowman.id, snowman);
      return snowman.id;
    });
  }
  /** 다른 눈사람에 손이 닿지 않는 빈 곳 */
  const awayFrom = (room: VillageRoom) =>
    openFields(1).find((p) =>
      [...room.state.snowmen.values()].every((s) => Math.hypot(s.x - p.x, s.z - p.z) > 4),
    )!;

  test('가득 차면 한 단짜리 가운데 가장 오래된 것부터 녹고, 쌓은 눈사람은 녹지 않는다', async () => {
    const code = createVillage(db, 'owner', Date.now(), Math.random);
    const a = await join({ kind: 'friend', code });
    const clock = handClock(a.room);
    const { snowmen } = a.room.state;
    const tiers = Array.from({ length: SNOWMEN_MAX }, (_, i) => (i === 3 || i === 7 ? 1 : 2));
    const old = fill(a.room, tiers);
    const drop = async () => {
      place(a.me, awayFrom(a.room));
      a.me.roll = 0.5;
      await send(a, clock, 'dropSnow');
    };
    await drop();
    expect(snowmen.size).toBe(SNOWMEN_MAX);
    expect(old.filter((id) => !snowmen.has(id))).toEqual(['old3']);
    await drop();
    expect(old.filter((id) => !snowmen.has(id))).toEqual(['old3', 'old7']);
    expect(a.rejected).toEqual([]);

    // 방금 놓은 둘도 쌓으면 더 녹일 것이 없다: 굴리던 것을 그대로 두고 까닭을 알린다
    for (const s of snowmen.values()) if (s.balls.length === 1) s.balls.push(0.3);
    const full = [...snowmen.keys()];
    await drop();
    expect(a.me.roll).toBe(0.5);
    expect([...snowmen.keys()]).toEqual(full);
    await send(a, clock, 'dropSnow', { discard: true });
    expect(a.me.roll).toBe(0.5);
    await vi.waitFor(() => expect(a.rejected).toEqual(['FULL', 'FULL']));
    // 가득 차도 곁의 것에는 쌓는다
    place(a.me, south(snowmen.get('old0')!, 1));
    await send(a, clock, 'dropSnow', { discard: true });
    expect([a.me.roll, snowmen.get('old0')!.balls.length]).toEqual([0, 3]);
  });

  /** owners가 네 개씩 차례로 두 단짜리를 세워 방을 가득 채운다. 놓인 순서대로 id를 돌려준다 */
  async function crowd(room: VillageRoom, clock: Clock, owners: readonly Joined[]) {
    const { snowmen } = room.state;
    for (let i = 0; i < SNOWMEN_MAX; i++) {
      const j = owners[Math.floor(i / 4)]!;
      place(j.me, awayFrom(room));
      j.me.roll = 0.5;
      await send(j, clock, 'dropSnow');
      [...snowmen.values()].at(-1)!.balls.push(0.3);
    }
    expect(snowmen.size).toBe(SNOWMEN_MAX);
    return [...snowmen.keys()];
  }

  test('공개 채널이 가득 차면 떠난 사람의 눈사람부터 단수와 상관없이 녹는다', async () => {
    const [a, b, c, d, e] = [await join(), await join(), await join(), await join(), await join()];
    const clock = handClock(a.room);
    const { snowmen } = a.room.state;
    const ids = await crowd(a.room, clock, [a, b, c, d]);
    // 있는 사람의 한 단짜리보다 떠난 사람의 것이 먼저다
    snowmen.get(ids[0]!)!.balls.splice(1);
    const drop = async (j: Joined) => {
      place(j.me, awayFrom(a.room));
      j.me.roll = 0.5;
      await send(j, clock, 'dropSnow');
      return ids.filter((id) => !snowmen.has(id));
    };
    await c.client.leave();
    b.client.reconnection.enabled = false;
    await b.client.leave(false);
    await vi.waitFor(() => expect([a.room.members.size, a.room.reconnecting]).toEqual([4, 1]));
    // 끊겨서 돌아올 수 있는 b의 것은 두고, 나간 c의 것을 오래된 순서로 녹인다
    expect(await drop(e)).toEqual([ids[8]]);
    expect(await drop(e)).toEqual([ids[8], ids[9]]);
    expect(snowmen.size).toBe(SNOWMEN_MAX);
    expect(e.rejected).toEqual([]);
  });

  test('친구 마을은 떠난 사람의 눈사람도 그대로 둔다', async () => {
    const code = createVillage(db, 'owner', Date.now(), Math.random);
    const joins: Joined[] = [];
    for (let i = 0; i < 5; i++) joins.push(await join({ kind: 'friend', code }));
    const [a, , , , e] = joins as [Joined, Joined, Joined, Joined, Joined];
    const clock = handClock(a.room);
    const ids = await crowd(a.room, clock, joins);
    await joins[1]!.client.leave();
    await vi.waitFor(() => expect(a.room.members.size).toBe(4));
    place(e.me, awayFrom(a.room));
    e.me.roll = 0.5;
    await send(e, clock, 'dropSnow');
    expect([...a.room.state.snowmen.keys()]).toEqual(ids);
    await vi.waitFor(() => expect(e.rejected).toEqual(['FULL']));
  });

  test('방이 찰 때까지는 한 사람이 몇 개든 세우고, 먼저 세운 것이 녹지 않는다', async () => {
    const a = await join();
    const clock = handClock(a.room);
    const { snowmen } = a.room.state;
    for (let i = 0; i < SNOWMEN_MAX; i++) {
      place(a.me, awayFrom(a.room));
      a.me.roll = 0.5;
      await send(a, clock, 'dropSnow');
      expect(snowmen.size).toBe(i + 1);
    }
    expect(a.rejected).toEqual([]);
  });

  test('한 사람이 작은 덩이를 계속 놓아도 친구들의 눈사람은 녹지 않고 DB에도 남는다', async () => {
    const code = createVillage(db, 'friend', Date.now(), Math.random);
    const spots = openFields(1);
    const saved = Array.from({ length: SNOWMEN_MAX }, (_, i) => ({
      ...{ id: `old${i}`, ...spots[i]!, ry: 0, balls: [0.5, 0.4, 0.3] },
      ...{ face: 'cat', hat: '', scarf: '', arms: '' },
      makers: [{ playerId: 'friend', nickname: '친구' }],
    }));
    saveVillageSnowmen(db, code, saved);
    const a = await join({ kind: 'friend', code });
    const clock = handClock(a.room);
    for (let i = 0; i < 20; i++) {
      place(a.me, spots[(i * 3 + SNOWMEN_MAX) % spots.length]!);
      await send(a, clock, 'rollSnow');
      await send(a, clock, 'dropSnow');
    }
    await a.room.disconnect();
    expect(villageSnowmen(db, code).map((s) => s.id)).toEqual(saved.map((s) => s.id));
  });

  test('없애 달라는 표시가 있으면 작은 덩이만 없애고, 손이 비어 바로 다른 일을 한다', async () => {
    const a = await join();
    const clock = handClock(a.room);
    const { snowmen } = a.room.state;
    place(a.me, FIELD);
    const drop = () => send(a, clock, 'dropSnow', { discard: true });
    await send(a, clock, 'rollSnow');
    // 모양이 틀리면 버린다
    await send(a, clock, 'dropSnow', { discard: 'yes' });
    expect(a.me.roll).toBe(ROLL_MIN_RADIUS);
    // 연타로 이미 없앤 뒤에 온 것은 아무 일도 하지 않는다
    for (let i = 0; i < 2; i++) await drop();
    expect([a.me.roll, snowmen.size, a.rejected]).toEqual([0, 0, []]);

    // 보통 걸음이 돌아오고(굴리는 중이면 못 가는 거리) 뛰고 던질 수 있다
    place(a.me, south(FIELD, -3));
    await send(a, clock, 'move', { ...south(FIELD, 3), ry: 0 });
    expect(a.me.z).toBeCloseTo(FIELD.z + 3, 3);
    await send(a, clock, 'jump');
    expect(a.room.members.get(a.client.sessionId)!.jumpedAt).toBe(a.room.now());
    await send(a, clock, 'throwSnow', { ry: 0, lift: 0 });
    await vi.waitFor(() => expect(a.thrown).toHaveLength(1));

    // 없앤 덩이의 걸음은 다시 굴리는 덩이로 넘어가지 않고, 세울 만큼 크면 놓는다
    await send(a, clock, 'rollSnow');
    expect(a.me.roll).toBe(ROLL_MIN_RADIUS);
    a.me.roll = SNOWMAN_MIN_RADIUS;
    await drop();
    expect([a.me.roll, snowmen.size]).toEqual([0, 1]);
    // 작아도 곁에 눈사람이 있으면 쌓는다
    const [s] = [...snowmen.values()];
    place(a.me, south(s!, 1));
    await send(a, clock, 'rollSnow');
    await drop();
    expect([a.me.roll, s!.balls.length]).toEqual([0, 2]);
    expect(a.rejected).toEqual([]);
  });

  test('너무 작은 덩이로는 새로 세우지 못하지만 쌓을 수는 있다(없애 달라는 표시가 없는 옛 클라이언트)', async () => {
    const a = await join();
    const clock = handClock(a.room);
    const { snowmen } = a.room.state;
    place(a.me, FIELD);
    await send(a, clock, 'rollSnow');
    await send(a, clock, 'dropSnow');
    expect([a.me.roll, snowmen.size]).toEqual([ROLL_MIN_RADIUS, 0]);
    await vi.waitFor(() => expect(a.rejected).toEqual(['TOO_SMALL']));
    a.me.roll = SNOWMAN_MIN_RADIUS;
    await send(a, clock, 'dropSnow');
    expect([a.me.roll, snowmen.size]).toEqual([0, 1]);
    await send(a, clock, 'rollSnow');
    await send(a, clock, 'dropSnow');
    expect([...snowmen.values()][0]!.balls).toHaveLength(2);
  });

  test('친구 마을은 방이 닫혀도 남고, 막힌 자리의 것은 버리고, 이름과 임자를 따라간다', async () => {
    const code = createVillage(db, 'owner', Date.now(), Math.random);
    const me = { kind: 'friend', code, playerId: 'keeper', nickname: '지킴이' } as const;
    const a = await join(me);
    const clock = handClock(a.room);
    place(a.me, FIELD);
    a.me.roll = 0.5;
    await send(a, clock, 'dropSnow');
    const id = [...a.room.state.snowmen.keys()][0]!;
    // 몰아서 저장하므로 아직 DB에는 없고, 방이 닫힐 때 남는다
    expect(villageSnowmen(db, code)).toEqual([]);
    await a.room.disconnect();
    const saved = villageSnowmen(db, code);
    expect(saved).toMatchObject([{ id, balls: [0.5], makers: [{ playerId: 'keeper' }] }]);

    saveVillageSnowmen(db, code, [...saved, { ...saved[0]!, id: 'stuck', x: 0.5, z: 0.5 }]);
    const b = await join({ ...me, playerId: 'guest', nickname: '손님' });
    const shown = b.room.state.snowmen.get(id)!;
    expect([...b.room.state.snowmen.keys()]).toEqual([id]);
    expect([[...shown.builders], [...shown.owners]]).toEqual([['지킴이'], []]);

    putPlayerProgress(db, createProgress('keeper', '새이름', 'female', 1));
    syncResident(db, 'keeper');
    expect([...shown.builders]).toEqual(['새이름']);
    moveSnowmen(db, 'keeper', 'guest');
    notifyPlayerMerged('keeper', 'guest');
    expect([...shown.owners]).toEqual([b.client.sessionId]);
    await b.room.disconnect();
    expect(villageSnowmen(db, code)).toMatchObject([
      { id, makers: [{ playerId: 'guest', nickname: '새이름' }] },
    ]);
  });
});
