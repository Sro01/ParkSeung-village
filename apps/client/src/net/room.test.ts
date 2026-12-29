import {
  packSnow,
  RECONNECT_GRACE_SEC,
  ROOM_CLOSE_EVENT_ENDED,
  ROOM_CLOSE_REPLACED,
  SHARED_VERSION,
  type JoinOptions,
} from '@psv/shared';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

interface FakePlayer {
  id: string;
  nickname: string;
  gender: string;
  outfitTop: string;
  outfitBottom: string;
  outfitHat: string;
  level: number;
  x: number;
  z: number;
  ry: number;
  chased: boolean;
  exclusive: string;
  emote: string;
  emoteAt: number;
}

function fakePlayer(id: string, x = 0, z = 0): FakePlayer {
  return {
    id,
    nickname: `주민${id}`,
    gender: 'male',
    outfitTop: 'top_basic',
    outfitBottom: 'bottom_basic',
    outfitHat: '',
    level: 1,
    x,
    z,
    ry: 0,
    chased: false,
    exclusive: '',
    emote: '',
    emoteAt: 0,
  };
}

type Cb = (...args: never[]) => void;

class FakeRoom {
  roomId: string;
  sessionId: string;
  reconnectionToken: string;
  connection = { isOpen: true };
  reconnection = { maxRetries: 15 };
  state = {
    players: new Map<string, FakePlayer>(),
    cat: { x: 5, z: 5, ry: 0, state: 'idle', targetId: '', mood: 'normal' },
    decorations: [] as string[],
    revealed: false,
    channelLabel: '',
  };
  sent: [string, unknown][] = [];
  private listeners = new Map<string, Set<Cb>>();
  private messages = new Map<string, Cb>();

  constructor(roomId: string, sessionId: string) {
    this.roomId = roomId;
    this.sessionId = sessionId;
    this.reconnectionToken = `${roomId}:tok-${sessionId}`;
  }

  private add(name: string, cb: Cb) {
    const set = this.listeners.get(name) ?? new Set<Cb>();
    set.add(cb);
    this.listeners.set(name, set);
  }
  private emit(name: string, ...args: unknown[]) {
    for (const cb of this.listeners.get(name) ?? []) (cb as (...a: unknown[]) => void)(...args);
  }

  onStateChange(cb: Cb) {
    this.add('state', cb);
  }
  onDrop(cb: Cb) {
    this.add('drop', cb);
  }
  onReconnect(cb: Cb) {
    this.add('reconnect', cb);
  }
  onLeave(cb: Cb) {
    this.add('leave', cb);
  }
  onError(cb: Cb) {
    this.add('error', cb);
  }
  onMessage(type: string, cb: Cb) {
    this.messages.set(type, cb);
    return () => this.messages.delete(type);
  }
  removeAllListeners() {
    this.listeners.clear();
    this.messages.clear();
  }
  send(type: string, payload: unknown) {
    this.sent.push([type, payload]);
  }
  ping(cb: (ms: number) => void) {
    cb(1);
  }
  leave = vi.fn((consented = true) => {
    const code = consented ? 4000 : 1006;
    this.emit('leave', code);
    return Promise.resolve(code);
  });

  // 테스트 조작
  patch(fn: (s: FakeRoom['state']) => void = () => undefined) {
    fn(this.state);
    this.emit('state', this.state);
  }
  message(type: string | number, payload: unknown) {
    (this.messages.get('*') as ((t: string | number, p: unknown) => void) | undefined)?.(
      type,
      payload,
    );
  }
  drop() {
    this.emit('drop', 1006);
  }
  reconnected(newToken: string) {
    this.emit('reconnect');
    this.reconnectionToken = newToken;
  }
  closed(code: number) {
    this.emit('leave', code);
  }
}

const sdk = vi.hoisted(() => ({
  joinOrCreate: vi.fn(),
  reconnect: vi.fn(),
  /** 상태의 눈사람이 바뀌었을 때 SDK가 부르는 것 */
  snowmanAdded: undefined as ((s: object) => void) | undefined,
  snowmanChanged: undefined as (() => void) | undefined,
}));

vi.mock('@colyseus/sdk', () => ({
  Client: class {
    joinOrCreate = sdk.joinOrCreate;
    reconnect = sdk.reconnect;
  },
  Callbacks: {
    get: () => ({
      onAdd(at: unknown, ...rest: unknown[]) {
        if (at === 'snowmen') sdk.snowmanAdded = rest[0] as (s: object) => void;
      },
      onRemove: () => undefined,
      onChange(_at: unknown, ...rest: unknown[]) {
        if (rest.length === 1) sdk.snowmanChanged = rest[0] as () => void;
      },
    }),
  },
}));

const { joinVillage, JoinError, ROOM_TOKEN_KEY } = await import('./room');
const { resumableRoom } = await import('./roomToken');

const options: JoinOptions = {
  kind: 'public',
  map: 'parkseung',
  playerId: 'p-1',
  nickname: '고양이집사',
  gender: 'female',
  outfit: { top: 'top_basic', bottom: 'bottom_basic', hat: null },
  level: 1,
};

function healthy(protocol = SHARED_VERSION) {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(JSON.stringify({ ok: true, protocol })))),
  );
}

let now = 1000;

beforeEach(() => {
  sessionStorage.clear();
  sdk.joinOrCreate.mockReset();
  sdk.reconnect.mockReset();
  now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  healthy();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** 서버에 닿지 않음(SDK는 숫자 코드 없는 오류를 던진다) */
const unreachable = () => Object.assign(new Error('Failed to fetch'), { code: undefined });
/** 서버가 답했지만 그 자리가 없음(재시작으로 방이 사라짐·유예 만료) */
const seatGone = () => Object.assign(new Error('room not found'), { code: 522 });

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (hidden ? 'hidden' : 'visible'),
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

async function joined(room = new FakeRoom('r1', 's-me')) {
  sdk.joinOrCreate.mockResolvedValueOnce(room);
  const handle = await joinVillage(options);
  return { room, handle };
}

describe('입장', () => {
  test('서버 프로토콜 버전이 다르면 OUTDATED로 거절하고 방에 들어가지 않는다', async () => {
    healthy(SHARED_VERSION + 1);
    const err = await joinVillage(options).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(JoinError);
    expect((err as InstanceType<typeof JoinError>).reason).toBe('OUTDATED');
    expect(sdk.joinOrCreate).not.toHaveBeenCalled();
  });

  test('서버에 닿지 않으면 NETWORK', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    const err = await joinVillage(options).catch((e: unknown) => e);
    expect((err as InstanceType<typeof JoinError>).reason).toBe('NETWORK');
  });

  test('서버의 입장 거절 메시지(NO_VILLAGE·BAD_OPTIONS)를 그대로 구분한다', async () => {
    sdk.joinOrCreate.mockRejectedValueOnce(Object.assign(new Error('NO_VILLAGE'), { code: 404 }));
    const a = await joinVillage({ ...options, kind: 'friend', code: 'abc234' }).catch(
      (e: unknown) => e,
    );
    expect((a as InstanceType<typeof JoinError>).reason).toBe('NO_VILLAGE');
    sdk.joinOrCreate.mockRejectedValueOnce(Object.assign(new Error('BAD_OPTIONS'), { code: 400 }));
    const b = await joinVillage(options).catch((e: unknown) => e);
    expect((b as InstanceType<typeof JoinError>).reason).toBe('BAD_OPTIONS');
  });

  test('101동이 안 열린 마을·꽉 찬 마을 거절도 구분한다', async () => {
    sdk.joinOrCreate.mockRejectedValueOnce(Object.assign(new Error('NOT_REVEALED'), { code: 403 }));
    const a = await joinVillage({ ...options, map: 'dong101' }).catch((e: unknown) => e);
    expect((a as InstanceType<typeof JoinError>).reason).toBe('NOT_REVEALED');
    sdk.joinOrCreate.mockRejectedValueOnce(Object.assign(new Error('VILLAGE_FULL'), { code: 409 }));
    const b = await joinVillage({ ...options, kind: 'friend', code: 'abc234' }).catch(
      (e: unknown) => e,
    );
    expect((b as InstanceType<typeof JoinError>).reason).toBe('VILLAGE_FULL');
  });

  test('입장하면 재접속 토큰을 sessionStorage에 남긴다', async () => {
    await joined();
    const saved = JSON.parse(sessionStorage.getItem(ROOM_TOKEN_KEY) ?? '{}') as { token?: string };
    expect(saved.token).toBe('r1:tok-s-me');
  });

  test('같은 방 조건의 토큰이 있으면 먼저 그 토큰으로 재접속한다', async () => {
    await joined();
    const again = new FakeRoom('r1', 's-me');
    sdk.reconnect.mockResolvedValueOnce(again);
    const handle = await joinVillage(options);
    expect(sdk.reconnect).toHaveBeenCalledWith('r1:tok-s-me');
    expect(handle.sessionId).toBe('s-me');
    expect(sdk.joinOrCreate).toHaveBeenCalledTimes(1);
  });

  test('이전 코드로 사람이 바뀌었으면 옛 사람의 자리로 돌아가지 않는다', async () => {
    await joined();
    sdk.joinOrCreate.mockResolvedValueOnce(new FakeRoom('r1', 's-new'));
    await joinVillage({ ...options, playerId: 'p-2' });
    expect(sdk.reconnect).not.toHaveBeenCalled();
    expect(sdk.joinOrCreate).toHaveBeenLastCalledWith('village', { ...options, playerId: 'p-2' });
  });

  test('토큰 재접속이 실패하면 같은 옵션으로 새로 입장한다', async () => {
    await joined();
    sdk.reconnect.mockRejectedValueOnce(new Error('expired'));
    sdk.joinOrCreate.mockResolvedValueOnce(new FakeRoom('r2', 's-new'));
    const handle = await joinVillage(options);
    expect(handle.sessionId).toBe('s-new');
    expect(sdk.joinOrCreate).toHaveBeenLastCalledWith('village', options);
  });
});

describe('방 상태 구독', () => {
  test('주민 추가·변경·제거와 채널 이름을 알린다(늦게 구독해도 이미 있는 주민을 받는다)', async () => {
    const { room, handle } = await joined();
    room.patch((s) => {
      s.players.set('s-me', fakePlayer('s-me'));
      s.players.set('s-b', fakePlayer('s-b'));
      s.channelLabel = '박승마을 1채널';
    });
    const added: string[] = [];
    const removed: string[] = [];
    const changed: string[] = [];
    handle.on('playerAdd', (p) => added.push(p.id));
    handle.on('playerRemove', (id) => removed.push(id));
    handle.on('playerChange', (p) => changed.push(`${p.id}:${p.emote}`));
    const labels: string[] = [];
    handle.on('channelLabel', (l) => labels.push(l));
    expect(added).toEqual(['s-me', 's-b']);
    expect(labels).toEqual(['박승마을 1채널']);

    room.patch((s) => {
      const b = s.players.get('s-b');
      if (b) b.emote = 'heart';
    });
    room.patch((s) => {
      const b = s.players.get('s-b');
      if (b) b.x = 1;
    });
    room.patch((s) => s.players.delete('s-b'));
    expect(changed).toEqual(['s-b:heart']);
    expect(removed).toEqual(['s-b']);
  });

  test('패치마다 위치를 버퍼에 쌓아 100ms 늦게 보간한다(씅질이도)', async () => {
    const { room, handle } = await joined();
    now = 1000;
    room.patch((s) => s.players.set('s-b', fakePlayer('s-b', 0, 0)));
    now = 1066;
    room.patch((s) => {
      const b = s.players.get('s-b');
      if (b) b.x = 0.66;
      s.cat.x = 5.66;
    });
    expect(handle.sample('s-b', 1133)?.x).toBeCloseTo(0.33);
    expect(handle.sampleCat(1133)?.x).toBeCloseTo(5.33);
  });

  test('장식·반전·씅질이 상태 변화를 알린다', async () => {
    const { room, handle } = await joined();
    room.patch();
    const decos: string[][] = [];
    const revealed: boolean[] = [];
    const cats: string[] = [];
    handle.on('decorations', (d) => decos.push([...d]));
    handle.on('revealed', (v) => revealed.push(v));
    handle.on('cat', (c) => cats.push(c.state));
    room.patch((s) => {
      s.decorations.push('deco_0');
      s.revealed = true;
      s.cat.state = 'walk';
    });
    expect(decos).toEqual([[], ['deco_0']]);
    expect(revealed).toEqual([false, true]);
    expect(cats).toEqual(['idle', 'walk']);
  });

  test('서버→클라 메시지를 이름별로 구독한다', async () => {
    const { room, handle } = await joined();
    const phrases: string[] = [];
    const off = handle.onEvent('phrase', (m) => phrases.push(`${m.from}:${m.id}`));
    room.message('phrase', { from: 's-b', id: 'hi' });
    room.message('chat', { from: 's-b', text: '안녕' });
    off();
    room.message('phrase', { from: 's-b', id: 'bye' });
    expect(phrases).toEqual(['s-b:hi']);
  });

  test('줄여서 온 눈덩이 메시지를 원래 이름과 칸으로 돌려준다', async () => {
    const { room, handle } = await joined();
    const heard: unknown[] = [];
    handle.onEvent('snowThrown', (m) => heard.push(m));
    handle.onEvent('snowHit', (m) => heard.push(m));
    const path = { x: 10.5, y: 1.35, z: 20.25, vx: 3, vy: 1.5, vz: -14.5 };
    const thrown = { id: 1, from: 's-b', ...path };
    const hit = { id: 1, x: 12, y: 1, z: 13.5, target: 's-me', froze: true };
    for (const { type, body } of [
      packSnow({ type: 'snowThrown', message: thrown }),
      packSnow({ type: 'snowHit', message: hit }),
    ])
      room.message(type, body);
    expect(heard).toEqual([thrown, hit]);
  });
});

describe('마이룸', () => {
  const home = '0123456789abcdef';
  const homeOptions: JoinOptions = {
    ...options,
    kind: 'friend',
    code: 'ABC234',
    map: 'myroom',
    home,
  };

  test('들어간 집을 토큰에 남겨 같은 집일 때만 그 자리로 재접속한다', async () => {
    sdk.joinOrCreate.mockImplementation(() => Promise.resolve(new FakeRoom('r1', 's-me')));
    const handle = await joinVillage(homeOptions);
    expect(handle.home).toBe(home);
    expect(resumableRoom(1000)).toEqual({ kind: 'friend', map: 'myroom', code: 'ABC234', home });
    await joinVillage({ ...homeOptions, home: undefined });
    expect(sdk.reconnect).not.toHaveBeenCalled();
    expect(resumableRoom(1000)?.home).toBeNull();
  });

  test('주인·배치·씅질이가 있는지를 알리고, 읽을 수 없는 배치는 빈 방으로 본다', async () => {
    const { room, handle } = await joined();
    const layout = vi.fn();
    const owner = vi.fn();
    const catHere = vi.fn();
    handle.on('homeLayout', layout);
    handle.on('homeOwner', owner);
    // 이 칸들이 없던 서버: 씅질이는 있고 배치는 비었다
    room.patch();
    handle.on('catHere', catHere);
    expect(layout).toHaveBeenLastCalledWith([]);
    expect(catHere).toHaveBeenLastCalledWith(true);

    const chair = { id: 'furn_chair', x: 1, z: 2, rot: 1 };
    room.patch((s) =>
      Object.assign(s, { homeOwner: 's-b', homeLayout: JSON.stringify([chair]), catHere: false }),
    );
    expect(layout).toHaveBeenLastCalledWith([chair]);
    expect(owner).toHaveBeenLastCalledWith('s-b');
    expect(catHere).toHaveBeenLastCalledWith(false);
    room.patch();
    expect(layout).toHaveBeenCalledTimes(2);
    room.patch((s) => Object.assign(s, { homeLayout: '[{' }));
    expect(layout).toHaveBeenLastCalledWith([]);
  });
});

describe('박승마을의 집', () => {
  test('사는 사람·내 homeId·들어온 집을 바뀔 때만 알리고, 늦게 구독해도 받는다', async () => {
    const { room, handle } = await joined();
    const early = vi.fn();
    handle.on('residents', early);
    // 집이 없던 서버: 비어 있다
    room.patch((s) => s.players.set('s-me', fakePlayer('s-me')));
    expect(early.mock.calls).toEqual([[[]]]);

    const resident = { homeId: 'h-b', house: 3, nickname: '츄르', visitors: 0 };
    const residents = new Map([['h-b', { ...resident }]]);
    room.patch((s) => {
      Object.assign(s, { residents, homeId: 'h-b' });
      Object.assign(s.players.get('s-me')!, { homeId: 'h-me' });
    });
    room.patch();
    expect(early).toHaveBeenCalledTimes(2);
    room.patch(() => (residents.get('h-b')!.visitors = 2));
    expect(early).toHaveBeenLastCalledWith([{ ...resident, visitors: 2 }]);

    const late = vi.fn();
    const mine = vi.fn();
    const home = vi.fn();
    handle.on('residents', late);
    handle.on('myHomeId', mine);
    handle.on('homeId', home);
    expect(late.mock.calls).toEqual([[[{ ...resident, visitors: 2 }]]]);
    expect(mine.mock.calls).toEqual([['h-me']]);
    expect(home.mock.calls).toEqual([['h-b']]);
    room.patch(() => residents.clear());
    expect(late).toHaveBeenLastCalledWith([]);
  });
});

describe('마이룸의 자리·불·벽지', () => {
  test('자리·벽지·꺼 둔 불을 알린다', async () => {
    const { room, handle } = await joined();
    const change = vi.fn();
    const off = vi.fn();
    const wall = vi.fn();
    room.patch((s) => s.players.set('s-b', fakePlayer('s-b')));
    handle.on('playerChange', change);
    handle.on('lightsOff', off);
    handle.on('homeWall', wall);
    expect(off).toHaveBeenLastCalledWith([]);
    room.patch((s) => {
      Object.assign(s, { homeWall: 'wall_mint', lightsOff: ['room'] });
      Object.assign(s.players.get('s-b')!, { seat: 'furn_sofa:1' });
    });
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ seat: 'furn_sofa:1' }));
    expect(off).toHaveBeenLastCalledWith(['room']);
    expect(wall).toHaveBeenLastCalledWith('wall_mint');
    room.patch();
    expect(off).toHaveBeenCalledTimes(2);
  });

  test('씅질이를 배웅했다가 다시 부르면 옛 자리와 보간하지 않는다', async () => {
    const { room, handle } = await joined();
    room.patch((s) => Object.assign(s, { catHere: true }));
    now += 50;
    room.patch((s) => Object.assign(s, { catHere: false }));
    now += 50;
    room.patch((s) => {
      Object.assign(s, { catHere: true });
      Object.assign(s.cat, { x: 9, z: 2 });
    });
    expect(handle.sampleCat(now)).toMatchObject({ x: 9, z: 2 });
  });

  test('앉겠다고 한 뒤 제자리에서 돈 방향은 move로 보내지 않고, 걸으면 보낸다', async () => {
    const { room, handle } = await joined();
    const moves = () => room.sent.filter(([type]) => type === 'move').length;
    handle.setLocalPose({ x: 3, z: 3, ry: 0 }, now);
    expect(moves()).toBe(1);
    handle.send('seat', { seat: 'furn_chair:0' });
    handle.setLocalPose({ x: 3, z: 3, ry: 1 }, now + 200);
    expect(moves()).toBe(1);
    handle.setLocalPose({ x: 3.2, z: 3, ry: 1 }, now + 300);
    expect(moves()).toBe(2);
  });
});

describe('내 자리(mySeat)', () => {
  const sat = async (seat = 'furn_chair:0') => {
    const { room, handle } = await joined();
    room.patch((s) => s.players.set('s-me', Object.assign(fakePlayer('s-me', 3, 3), { seat })));
    const seatIs = (next: string) =>
      room.patch((s) => Object.assign(s.players.get('s-me')!, { seat: next }));
    return { room, handle, seatIs };
  };

  test('일어나겠다고 하면 서버 답 전에도 서 있고, 같은 자리에 바로 다시 앉을 수 있다', async () => {
    const { handle, seatIs } = await sat();
    expect(handle.mySeat).toBe('furn_chair:0');
    handle.send('seat', { seat: null });
    seatIs('furn_chair:0');
    expect(handle.mySeat).toBe('');
    // 서버가 일어나기와 앉기를 한 번에 처리하면 상태는 비지 않는다
    handle.send('seat', { seat: 'furn_chair:0' });
    expect(handle.mySeat).toBe('furn_chair:0');
    seatIs('');
    expect(handle.mySeat).toBe('');
  });

  test('일어나기가 버려졌으면 선 채로 다시 보낸다', async () => {
    const { room, handle } = await sat();
    const stands = () => room.sent.filter(([type]) => type === 'seat').length;
    handle.send('seat', { seat: null });
    handle.setLocalPose({ x: 3, z: 3, ry: 0 });
    expect(stands()).toBe(1);
    now += 1600;
    handle.setLocalPose({ x: 3, z: 3, ry: 0 });
    handle.setLocalPose({ x: 3, z: 3, ry: 0 });
    expect(stands()).toBe(2);
    expect(room.sent.at(-1)).toEqual(['seat', { seat: null }]);
    expect(handle.mySeat).toBe('');
  });

  test('앉기는 답을 기다리는 동안 한 번만 보내고, 걸어서 취소했거나 일어났으면 다시 보낸다', async () => {
    const { room, handle, seatIs } = await sat('');
    const asked = () => room.sent.flatMap(([type, p]) => (type === 'seat' ? [p] : []));
    handle.setLocalPose({ x: 3, z: 3, ry: 0 });
    handle.send('seat', { seat: 'prop:1:0' });
    handle.send('seat', { seat: 'prop:2:1' });
    expect(asked()).toEqual([{ seat: 'prop:1:0' }]);
    handle.setLocalPose({ x: 3.2, z: 3, ry: 0 });
    handle.send('seat', { seat: 'prop:2:1' });
    expect(asked()).toHaveLength(2);
    seatIs('prop:2:1');
    // 서버가 일으킨 직후에도 막히지 않는다
    seatIs('');
    handle.send('seat', { seat: 'prop:2:1' });
    expect(asked()).toHaveLength(3);
  });

  test('답보다 서버의 위치 맞춤이 먼저 와도 앉기가 취소되지 않고, 앉은 채 위치만 바뀌어도 앉아 있다', async () => {
    const { room, handle, seatIs } = await sat('');
    // 씬처럼 서버가 준 위치를 다음 프레임부터 쓴다
    let pose = { x: 3, z: 3, ry: 0 };
    handle.onEvent('position', (p) => {
      pose = { ...p };
    });
    handle.setLocalPose(pose);
    handle.send('seat', { seat: 'furn_chair:0' });
    room.message('position', { x: 2.5, z: 3, ry: 0 });
    handle.setLocalPose(pose);
    seatIs('furn_chair:0');
    expect(handle.mySeat).toBe('furn_chair:0');
    room.message('position', { x: 1.5, z: 4, ry: 0 });
    seatIs('furn_chair:0');
    expect(handle.mySeat).toBe('furn_chair:0');
    // move가 나가면 서버가 일으킨다
    expect(room.sent.some(([type]) => type === 'move')).toBe(false);
  });

  test.each([100, 700, 1400])(
    '왕복 %ims: 자리를 바꿔 앉자마자 걸으면 늦게 온 상태가 어느 자리로도 끌고 가지 않는다',
    async (rtt) => {
      const { room, handle, seatIs } = await sat('A');
      const later: { at: number; run: () => void }[] = [];
      let read = room.sent.length;
      let serverSeat = 'A';
      // 한 프레임: 보낸 것은 rtt/2 뒤 서버에 닿고, 서버가 바꾼 상태는 다시 rtt/2 뒤 온다
      const frame = () => {
        now += 20;
        for (const [type, payload] of room.sent.slice(read)) {
          const at = now + rtt / 2;
          const run = () => {
            const next = type === 'seat' ? ((payload as { seat: string | null }).seat ?? '') : '';
            if (next === serverSeat) return;
            serverSeat = next;
            later.push({ at: now + rtt / 2, run: () => seatIs(next) });
          };
          if (type === 'seat' || type === 'move') later.push({ at, run });
        }
        read = room.sent.length;
        for (const due of later.filter((l) => l.at <= now)) {
          later.splice(later.indexOf(due), 1);
          due.run();
        }
      };
      let x = 3;
      const walk = (ms: number) => {
        for (let t = 0; t < ms; t += 20) {
          handle.setLocalPose({ x: (x += 0.05), z: 3, ry: 0 });
          expect(handle.mySeat).toBe('');
          frame();
        }
      };
      handle.setLocalPose({ x, z: 3, ry: 0 });
      frame();
      handle.send('seat', { seat: 'A' });
      for (let t = 0; t <= rtt * 2; t += 20) frame();
      expect(handle.mySeat).toBe('A');

      handle.send('seat', { seat: null });
      walk(100);
      handle.send('seat', { seat: 'B' });
      walk(rtt * 2 + 200);
      expect(serverSeat).toBe('');

      // 다시 누르면 그 답은 따른다
      handle.send('seat', { seat: 'B' });
      expect(handle.mySeat).toBe('');
      for (let t = 0; t <= rtt * 2; t += 20) {
        handle.setLocalPose({ x, z: 3, ry: 0 });
        frame();
      }
      expect(handle.mySeat).toBe('B');
      seatIs('');
      expect(handle.mySeat).toBe('');
    },
  );

  test('달리다 앉으면 지금 자리를 먼저 알리고, 답이 올 때까지만 앉는 중이다', async () => {
    const { room, handle, seatIs } = await sat('');
    handle.setLocalPose({ x: 3.2, z: 3, ry: 0 }, now);
    handle.setLocalPose({ x: 3.4, z: 3, ry: 0 }, now + 10);
    room.sent.length = 0;
    expect(handle.sittingDown).toBe(false);
    handle.send('seat', { seat: 'furn_chair:0' });
    expect(room.sent.map(([type]) => type)).toEqual(['move', 'seat']);
    expect(handle.sittingDown).toBe(true);
    seatIs('furn_chair:0');
    expect([handle.sittingDown, handle.mySeat]).toEqual([false, 'furn_chair:0']);
  });

  test('앉기 답이 오기 전에 걸으면 늦게 온 답이 앉히지 않는다', async () => {
    const { handle, seatIs } = await sat('');
    handle.setLocalPose({ x: 3, z: 3, ry: 0 }, now);
    handle.send('seat', { seat: 'furn_chair:0' });
    handle.setLocalPose({ x: 3.2, z: 3, ry: 0 }, now + 20);
    seatIs('furn_chair:0');
    expect(handle.mySeat).toBe('');
    handle.send('seat', { seat: 'furn_chair:0' });
    expect(handle.mySeat).toBe('furn_chair:0');
  });
});

describe('이동 송신', () => {
  test('setLocalPose는 80ms마다, 바뀐 값만 move로 보낸다', async () => {
    const { room, handle } = await joined();
    room.patch((s) => s.players.set('s-me', fakePlayer('s-me', 9, 21)));
    handle.setLocalPose({ x: 9, z: 21, ry: 0 }, 0);
    expect(room.sent).toEqual([]);
    handle.setLocalPose({ x: 9.1, z: 21, ry: 0 }, 10);
    handle.setLocalPose({ x: 9.2, z: 21, ry: 0 }, 50);
    handle.setLocalPose({ x: 9.3, z: 21, ry: 0 }, 100);
    expect(room.sent).toEqual([
      ['move', { x: 9.1, z: 21, ry: 0 }],
      ['move', { x: 9.3, z: 21, ry: 0 }],
    ]);
  });

  test('서버가 이동을 거부하면 구독자에게 되돌릴 위치를 알리고 그 자리는 다시 보내지 않는다', async () => {
    const { room, handle } = await joined();
    room.patch((s) => s.players.set('s-me', fakePlayer('s-me', 9, 21)));
    const back: number[] = [];
    handle.onEvent('position', (p) => back.push(p.x));
    handle.setLocalPose({ x: 20, z: 21, ry: 0 }, 0);
    room.message('position', { x: 9, z: 21, ry: 0 });
    handle.setLocalPose({ x: 9, z: 21, ry: 0 }, 500);
    expect(back).toEqual([9]);
    expect(room.sent).toHaveLength(1);
  });

  test('send는 메시지 이름·모양 그대로 보낸다', async () => {
    const { room, handle } = await joined();
    handle.send('phrase', { id: 'hi' });
    handle.send('chat', { text: '안녕' });
    expect(room.sent).toEqual([
      ['phrase', { id: 'hi' }],
      ['chat', { text: '안녕' }],
    ]);
  });
});

describe('연결 상태·재접속', () => {
  test('끊기면 reconnecting, SDK가 다시 붙으면 connected로 돌아오고 새 토큰을 저장한다', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const { room, handle } = await joined();
    const statuses: string[] = [];
    handle.onStatus((s) => statuses.push(s));
    room.drop();
    room.reconnected('r1:tok-2');
    await vi.runAllTimersAsync();
    expect(statuses).toEqual(['reconnecting', 'connected']);
    const saved = JSON.parse(sessionStorage.getItem(ROOM_TOKEN_KEY) ?? '{}') as { token?: string };
    expect(saved.token).toBe('r1:tok-2');
    vi.useRealTimers();
  });

  test('다른 곳에서 같은 주민으로 들어와 밀려나면(4100) 재접속하지 않고 replaced로 닫힌다', async () => {
    const { room, handle } = await joined();
    const closed: (string | undefined)[] = [];
    handle.onStatus((s, reason) => {
      if (s === 'closed') closed.push(reason);
    });
    room.closed(ROOM_CLOSE_REPLACED);
    await Promise.resolve();
    expect(closed).toEqual(['replaced']);
    expect(sdk.reconnect).not.toHaveBeenCalled();
    expect(sdk.joinOrCreate).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(ROOM_TOKEN_KEY)).toBe(null);
  });

  test('이벤트가 끝나 닫히거나(4101) 끊긴 사이 끝났으면 재접속하지 않고 eventEnded로 닫힌다', async () => {
    const closedBy = async (code: number) => {
      const { room, handle } = await joined();
      const closed: (string | undefined)[] = [];
      handle.onStatus((s, reason) => s === 'closed' && closed.push(reason));
      room.closed(code);
      await vi.waitFor(() => expect(closed).toHaveLength(1));
      return closed[0];
    };
    expect(await closedBy(ROOM_CLOSE_EVENT_ENDED)).toBe('eventEnded');
    expect(sdk.reconnect).not.toHaveBeenCalled();
    sdk.reconnect.mockRejectedValueOnce(Object.assign(new Error('gone'), { code: 4214 }));
    const { room, handle } = await joined();
    const closed: (string | undefined)[] = [];
    handle.onStatus((s, reason) => s === 'closed' && closed.push(reason));
    sdk.joinOrCreate.mockRejectedValueOnce(Object.assign(new Error('EVENT_ENDED'), { code: 403 }));
    room.closed(4001);
    await vi.waitFor(() => expect(closed).toEqual(['eventEnded']));
  });

  test('SDK 자동 재접속이 실패하면 토큰 재접속 → 새 입장 순으로 되살리고 새 방으로 갈아탄다', async () => {
    const { room, handle } = await joined();
    room.patch((s) => {
      s.players.set('s-me', fakePlayer('s-me'));
      s.players.set('s-b', fakePlayer('s-b'));
    });
    const removed: string[] = [];
    const added: string[] = [];
    handle.on('playerRemove', (id) => removed.push(id));
    handle.on('playerAdd', (p) => added.push(p.id));
    const statuses: string[] = [];
    handle.onStatus((s) => statuses.push(s));

    sdk.reconnect.mockRejectedValueOnce(seatGone());
    const fresh = new FakeRoom('r1', 's-me2');
    sdk.joinOrCreate.mockResolvedValueOnce(fresh);
    room.closed(4003);
    await vi.waitFor(() => expect(statuses).toEqual(['reconnecting', 'connected']));
    expect(sdk.reconnect).toHaveBeenCalledWith('r1:tok-s-me');
    expect(handle.sessionId).toBe('s-me2');
    expect(removed.sort()).toEqual(['s-b', 's-me']);
    fresh.patch((s) => s.players.set('s-me2', fakePlayer('s-me2')));
    expect(added).toEqual(['s-me', 's-b', 's-me2']);
  });

  test('상태가 아직 풀리지 않은 방(재접속 중 SDK가 새 스키마를 막 만든 때)도 빈 상태로 읽힌다', async () => {
    const room = new FakeRoom('r1', 's-me');
    (room as unknown as { state: object }).state = {};
    const { handle } = await joined(room);
    expect(handle.state.players.get('s-me')).toBeUndefined();
    expect(handle.state.players.size).toBe(0);
    expect(handle.state.cat).toBeUndefined();
    expect([...handle.state.decorations]).toEqual([]);
  });

  test('leave()는 동의 퇴장: 재접속하지 않고 토큰을 지운다', async () => {
    const { room, handle } = await joined();
    const closed: (string | undefined)[] = [];
    handle.onStatus((s, reason) => {
      if (s === 'closed') closed.push(reason);
    });
    await handle.leave();
    expect(room.leave).toHaveBeenCalledWith(true);
    expect(closed).toEqual(['left']);
    expect(sdk.reconnect).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(ROOM_TOKEN_KEY)).toBe(null);
  });
});

describe('서버가 멈췄을 때 재접속(서버 유예 시간에 맞춤)', () => {
  const GRACE_MS = RECONNECT_GRACE_SEC * 1000;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(document, 'visibilityState');
  });

  function watch(handle: Awaited<ReturnType<typeof joinVillage>>) {
    const statuses: string[] = [];
    const closed: (string | undefined)[] = [];
    handle.onStatus((s, reason) => {
      statuses.push(s);
      if (s === 'closed') closed.push(reason);
    });
    return { statuses, closed };
  }

  test('SDK 자동 재접속은 짧은 끊김만 맡는다(오래 붙잡지 않게 횟수를 줄인다)', async () => {
    const { room } = await joined();
    expect(room.reconnection.maxRetries).toBeLessThanOrEqual(6);
  });

  test('서버에 닿지 않는 동안 유예 시간 안에서 간격을 늘려 가며 토큰 재접속을 되풀이하고, 돌아오면 같은 자리로 복귀한다', async () => {
    const { room, handle } = await joined();
    const { statuses, closed } = watch(handle);
    sdk.reconnect.mockRejectedValue(unreachable());
    room.drop();
    room.closed(4001);

    await vi.advanceTimersByTimeAsync(8_000);
    expect(closed).toEqual([]);
    expect(statuses).toEqual(['reconnecting']);
    const tries = sdk.reconnect.mock.calls.length;
    expect(tries).toBeGreaterThanOrEqual(4);
    expect(tries).toBeLessThanOrEqual(8);
    expect(sdk.joinOrCreate).toHaveBeenCalledTimes(1);

    const back = new FakeRoom('r1', 's-me');
    sdk.reconnect.mockReset();
    sdk.reconnect.mockResolvedValue(back);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(statuses).toEqual(['reconnecting', 'connected']);
    expect(handle.sessionId).toBe('s-me');
    expect(sdk.reconnect).toHaveBeenCalledWith('r1:tok-s-me');
    expect(sdk.joinOrCreate).toHaveBeenCalledTimes(1);
  });

  test('서버가 다시 떴는데 그 자리가 없으면(재시작) 기다리지 않고 같은 옵션으로 새로 입장한다', async () => {
    const { room, handle } = await joined();
    const { statuses, closed } = watch(handle);
    sdk.reconnect.mockRejectedValue(unreachable());
    room.closed(4001);
    await vi.advanceTimersByTimeAsync(8_000);

    sdk.reconnect.mockReset();
    sdk.reconnect.mockRejectedValue(seatGone());
    sdk.joinOrCreate.mockResolvedValueOnce(new FakeRoom('r9', 's-new'));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(closed).toEqual([]);
    expect(statuses).toEqual(['reconnecting', 'connected']);
    expect(handle.sessionId).toBe('s-new');
    expect(sdk.joinOrCreate).toHaveBeenLastCalledWith('village', options);
  });

  test('새로 입장할 때 어디서 왔는지는 보내지 않는다(포털이나 게임 아치 앞으로 옮겨지지 않게)', async () => {
    const room = new FakeRoom('r1', 's-me');
    sdk.joinOrCreate.mockResolvedValueOnce(room);
    await joinVillage({ ...options, fromMap: 'dong101', fromClone: true });
    sdk.reconnect.mockRejectedValue(seatGone());
    sdk.joinOrCreate.mockResolvedValueOnce(new FakeRoom('r9', 's-new'));
    room.closed(4001);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sdk.joinOrCreate).toHaveBeenCalledTimes(2);
    expect(sdk.joinOrCreate).toHaveBeenLastCalledWith('village', options);
  });

  test('유예 시간이 지나도록 닿지 않으면 새 입장을 몇 번 더 해 본 뒤에야 lost로 닫는다(약 30~40초)', async () => {
    const { room, handle } = await joined();
    const { closed } = watch(handle);
    sdk.reconnect.mockRejectedValue(unreachable());
    sdk.joinOrCreate.mockRejectedValue(unreachable());
    room.drop();
    room.closed(4003);

    await vi.advanceTimersByTimeAsync(GRACE_MS + 5_000);
    expect(closed).toEqual([]);
    const reconnectsInGrace = sdk.reconnect.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sdk.reconnect.mock.calls.length).toBe(reconnectsInGrace);
    expect(sdk.joinOrCreate.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(closed).toEqual([]);

    await vi.advanceTimersByTimeAsync(15_000);
    expect(closed).toEqual(['lost']);
  });

  test('서버가 입장을 거절하는 이유(BAD_OPTIONS 등)는 다시 해도 같아서 곧바로 닫는다', async () => {
    const { room, handle } = await joined();
    const { closed } = watch(handle);
    sdk.reconnect.mockRejectedValue(seatGone());
    sdk.joinOrCreate.mockRejectedValue(Object.assign(new Error('BAD_OPTIONS'), { code: 400 }));
    room.closed(4001);
    await vi.advanceTimersByTimeAsync(100);
    expect(closed).toEqual(['lost']);
  });

  test('탭이 가려져 있는 동안은 포기하지 않고, 돌아오면 이어서 시도한다', async () => {
    const { room, handle } = await joined();
    const { statuses, closed } = watch(handle);
    sdk.reconnect.mockRejectedValue(unreachable());
    sdk.joinOrCreate.mockRejectedValue(unreachable());
    room.closed(4001);
    await vi.advanceTimersByTimeAsync(3_000);
    setHidden(true);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(closed).toEqual([]);

    sdk.reconnect.mockReset();
    sdk.reconnect.mockRejectedValue(seatGone());
    sdk.joinOrCreate.mockReset();
    sdk.joinOrCreate.mockResolvedValue(new FakeRoom('r2', 's-back'));
    setHidden(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(statuses).toEqual(['reconnecting', 'connected']);
    expect(handle.sessionId).toBe('s-back');
  });

  test('재접속을 기다리는 중에 나가면 더 시도하지 않고 left로 닫는다', async () => {
    const { room, handle } = await joined();
    const { closed } = watch(handle);
    sdk.reconnect.mockRejectedValue(unreachable());
    room.closed(4001);
    await vi.advanceTimersByTimeAsync(2_000);
    const tries = sdk.reconnect.mock.calls.length;
    await handle.leave();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(closed).toEqual(['left']);
    expect(sdk.reconnect.mock.calls.length).toBe(tries);
  });
});

test('눈사람은 바뀐 때만 새로 알리고, 늦게 구독해도 지금 것을 준다', async () => {
  const { room, handle } = await joined();
  const man = { id: 'm1', x: 1, z: 2, ry: 0, balls: [0.5], face: '', hat: '', scarf: '', arms: '' };
  const snowmen = new Map([['m1', { ...man, builders: ['하나'], owners: [] as string[] }]]);
  Object.assign(room.state, { snowmen });
  const seen: (readonly { hat: string }[])[] = [];
  handle.on('snowmen', (list) => seen.push(list));
  room.patch();
  const first = seen.at(-1);
  expect(first).toMatchObject([{ id: 'm1', balls: [0.5], builders: ['하나'] }]);
  const count = seen.length;
  room.patch((s) => s.players.set('a', fakePlayer('a', 3)));
  expect(seen).toHaveLength(count);

  sdk.snowmanAdded?.(snowmen.get('m1')!);
  snowmen.get('m1')!.hat = 'santa';
  sdk.snowmanChanged?.();
  room.patch();
  expect(seen).toHaveLength(count + 1);
  expect([first?.[0]?.hat, seen.at(-1)?.[0]?.hat]).toEqual(['', 'santa']);
  const late = vi.fn();
  handle.on('snowmen', late);
  expect(late).toHaveBeenCalledWith(seen.at(-1));
});
