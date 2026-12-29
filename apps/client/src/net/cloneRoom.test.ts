import { SHARED_VERSION, type CloneJoinOptions } from '@psv/shared';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

type Cb = (...args: unknown[]) => void;

class FakeRoom {
  sessionId: string;
  reconnectionToken: string;
  connection = { isOpen: true };
  reconnection = { maxRetries: 15 };
  sent: [string, unknown][] = [];
  state = {
    phase: 'playing',
    matchId: 'm1',
    map: 'clonePlaza',
    pick: '',
    tick: 0,
    cats: new Map([['c1', { id: 'c1', x: 1, z: 2, ry: 0, action: 'idle' }]]),
    members: new Map(),
  };
  private listeners = new Map<string, Cb>();
  private dead = false;

  constructor(sessionId = 's-me') {
    this.sessionId = sessionId;
    this.reconnectionToken = `r1:tok-${sessionId}`;
  }

  onStateChange(cb: Cb) {
    this.listeners.set('state', cb);
  }
  onDrop(cb: Cb) {
    this.listeners.set('drop', cb);
  }
  onReconnect(cb: Cb) {
    this.listeners.set('reconnect', cb);
  }
  onLeave(cb: Cb) {
    this.listeners.set('leave', cb);
  }
  onMessage(_type: string, cb: Cb) {
    this.listeners.set('message', cb);
  }
  removeAllListeners() {
    this.listeners.clear();
    this.dead = true;
  }
  send(type: string, payload: unknown) {
    this.sent.push([type, payload]);
  }
  ping(cb: () => void) {
    cb();
  }
  // SDK처럼 이미 끝난 방의 leave는 답이 오지 않는다
  leave = vi.fn(() => {
    if (this.dead) return new Promise<number>(() => undefined);
    this.listeners.get('leave')?.(4000);
    return Promise.resolve(4000);
  });

  emit(name: 'state' | 'drop' | 'reconnect' | 'leave', ...args: unknown[]) {
    this.listeners.get(name)?.(...(name === 'state' ? [this.state] : args));
  }
  message(type: string, payload: unknown) {
    this.listeners.get('message')?.(type, payload);
  }
}

const sdk = vi.hoisted(() => ({ joinOrCreate: vi.fn(), reconnect: vi.fn() }));
vi.mock('@colyseus/sdk', () => ({
  Client: class {
    joinOrCreate = sdk.joinOrCreate;
    reconnect = sdk.reconnect;
  },
  Callbacks: { get: () => ({}) },
}));

const { joinClone } = await import('./cloneRoom');
const { takeSeat } = await import('./room');
const { CLONE_TOKEN_KEY } = await import('./roomToken');

const options: CloneJoinOptions = {
  code: 'ABC234',
  playerId: 'p-1',
  nickname: '지은',
  gender: 'female',
  outfit: { top: 'top_basic', bottom: 'bottom_basic', hat: null },
};

const input = { x: 1, z: 0, run: false, act: null };

async function joined(room = new FakeRoom()) {
  sdk.joinOrCreate.mockResolvedValueOnce(room);
  const handle = await joinClone(options);
  room.emit('state');
  return { room, handle };
}

beforeEach(() => {
  sessionStorage.clear();
  sdk.joinOrCreate.mockReset();
  sdk.reconnect.mockReset();
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ ok: true, protocol: SHARED_VERSION }))),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('게임 방 접속', () => {
  test('clone 방에 들어가 토큰을 따로 남기고, 상태가 올 때마다 알리며 씅질이 자리를 보간한다', async () => {
    const room = new FakeRoom();
    sdk.joinOrCreate.mockResolvedValueOnce(room);
    const handle = await joinClone(options);
    expect(sdk.joinOrCreate).toHaveBeenCalledWith('clone', options);
    expect(JSON.parse(sessionStorage.getItem(CLONE_TOKEN_KEY)!)).toMatchObject({
      code: 'ABC234',
      playerId: 'p-1',
      token: 'r1:tok-s-me',
    });
    expect(handle.state.matchId).toBe('');
    const patch = vi.fn();
    handle.onPatch(patch);
    room.emit('state');
    expect(patch).toHaveBeenCalledOnce();
    expect(handle.sample('c1', performance.now())).toEqual({ x: 1, z: 2, ry: 0 });
    room.state.cats = new Map();
    room.emit('state');
    expect(handle.sample('c1', performance.now())).toBeNull();
  });

  test('같은 마을·같은 사람의 토큰이 있으면 그 자리로 돌아간다', async () => {
    sessionStorage.setItem(
      CLONE_TOKEN_KEY,
      JSON.stringify({ token: 'r1:old', code: 'ABC234', playerId: 'p-1', savedAt: Date.now() }),
    );
    sdk.reconnect.mockResolvedValueOnce(new FakeRoom());
    await joinClone(options);
    expect(sdk.reconnect).toHaveBeenCalledWith('r1:old');
    expect(sdk.joinOrCreate).not.toHaveBeenCalled();
  });

  test('input은 seq를 붙여 보내고, 끊겨 있으면 쌓지 않고 null. connected는 SDK가 확인을 보낸 뒤에 알린다', async () => {
    const { room, handle } = await joined();
    expect(handle.sendInput(input)).toBe(0);
    expect(handle.sendInput(input)).toBe(1);
    expect(room.sent.at(-1)).toEqual(['input', { ...input, seq: 1 }]);

    const seen: string[] = [];
    handle.onStatus((s) => seen.push(s));
    room.connection.isOpen = false;
    room.emit('drop');
    expect(handle.sendInput(input)).toBeNull();
    expect(room.sent).toHaveLength(2);

    room.connection.isOpen = true;
    room.emit('reconnect');
    expect(seen).toEqual(['reconnecting']);
    await Promise.resolve();
    expect(seen).toEqual(['reconnecting', 'connected']);
    expect(handle.sendInput(input)).toBe(2);
  });

  test('본인에게만 온 값은 지금 판의 것만 주고, 새 판이면 비운다', async () => {
    const { room, handle } = await joined();
    const self = { matchId: 'm1', cat: 'c1', eaten: [0], out: false };
    room.message('self', self);
    room.message('ack', { seq: 3, tick: 7 });
    expect(handle.mine.self).toEqual(self);
    expect(handle.mine.ack).toEqual({ seq: 3, tick: 7 });
    room.state.matchId = 'm2';
    room.emit('state');
    expect(handle.mine).toEqual({ self: null, ack: null, identities: null, result: null });
  });

  test('버린 재접속이 끝나기 전에는 새 자리를 잡지 않고, 늦게 붙은 자리는 내보낸다', async () => {
    const { room, handle } = await joined();
    let succeed!: (r: FakeRoom) => void;
    sdk.reconnect.mockReturnValueOnce(new Promise((r) => (succeed = r)));
    room.emit('leave', 4001);
    await vi.waitFor(() => expect(sdk.reconnect).toHaveBeenCalled());
    await handle.leave();

    const village = vi.fn(() => Promise.resolve('village'));
    const taken = takeSeat(null, () => undefined, vi.fn(), village);
    await new Promise((r) => setTimeout(r, 20));
    expect(village).not.toHaveBeenCalled();
    const late = new FakeRoom('s-late');
    succeed(late);
    expect(await taken).toBe('village');
    expect(late.leave).toHaveBeenCalledWith(true);
  });

  test('나간 뒤에 재접속이 거절되면 새로 입장하지 않는다', async () => {
    const { room, handle } = await joined();
    let fail!: (e: unknown) => void;
    sdk.reconnect.mockReturnValueOnce(new Promise((_, r) => (fail = r)));
    room.emit('leave', 4001);
    await vi.waitFor(() => expect(sdk.reconnect).toHaveBeenCalled());
    await handle.leave();
    fail(Object.assign(new Error('seat expired'), { code: 524 }));
    await takeSeat(
      null,
      () => undefined,
      vi.fn(),
      () => Promise.resolve(),
    );
    expect(sdk.joinOrCreate).toHaveBeenCalledOnce();
  });

  test('되살리는 중에 나가면 죽은 방의 답을 기다리지 않는다', async () => {
    const { room, handle } = await joined();
    sdk.reconnect.mockReturnValue(new Promise(() => undefined));
    const closed: unknown[] = [];
    handle.onStatus((s, reason) => s === 'closed' && closed.push(reason));
    room.emit('leave', 4001);
    await handle.leave();
    expect(closed).toEqual(['left']);
    expect(sessionStorage.getItem(CLONE_TOKEN_KEY)).toBeNull();
  });
});
