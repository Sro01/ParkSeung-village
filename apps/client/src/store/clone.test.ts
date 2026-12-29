import {
  CLONE_TUNING,
  createProgress,
  type CloneMemberView,
  type CloneServerMessages,
  type JoinOptions,
} from '@psv/shared';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { CloneRoomHandle, CloneStateView } from '@/net/cloneRoom';
import type { CloseReason, ConnectionStatus, RoomHandle } from '@/net/room';
import { CLONE_TOKEN_KEY } from '@/net/roomToken';
import {
  cloneAgain,
  cloneViewOf,
  enterClone,
  leaveClone,
  resumeClone,
  useCloneStore,
} from './clone';
import { useProgressStore } from './progress';
import { enterRoom, leaveRoom } from './room';
import { useSessionStore } from './session';

const mocks = vi.hoisted(() => ({
  joinClone: vi.fn(),
  joinVillage: vi.fn(),
  createCloneScene: vi.fn(),
  disposed: vi.fn(),
}));

vi.mock('@/net/cloneRoom', () => ({ joinClone: mocks.joinClone }));
vi.mock('@/net/room', () => ({
  joinVillage: mocks.joinVillage,
  joinFailureOf: (e: Error) => e.message,
}));
vi.mock('@/render/sandbox/sandboxScene', () => ({
  preloadSandbox: vi.fn(() => Promise.resolve()),
  createSandbox: vi.fn(() => new Promise(() => undefined)),
}));
vi.mock('@/render/clone/scene', () => ({
  createCloneScene: mocks.createCloneScene,
  preloadCloneScene: vi.fn(() => Promise.resolve()),
}));
vi.mock('@/render/stage', () => ({
  getStage: () => Promise.resolve({ input: { on: () => () => undefined } }),
}));
vi.mock('@/persistence/backupSync', () => ({
  scheduleBackup: vi.fn(),
  cancelPendingBackup: vi.fn(),
  onBackupSaved: vi.fn(() => () => undefined),
  installBackupOnHide: vi.fn(() => () => undefined),
}));

const member = (id: string, role: CloneMemberView['role'] = 'waiting'): CloneMemberView => ({
  id,
  nickname: id,
  wins: 0,
  ready: false,
  role,
});

function fakeClone(code = 'ABC234') {
  const events = new Map<string, (payload: never) => void>();
  const patches = new Set<() => void>();
  const statuses = new Set<(s: ConnectionStatus, r?: CloseReason) => void>();
  const state = {
    phase: 'lobby',
    matchId: '',
    map: '',
    pick: '',
    tick: 0,
    cats: new Map(),
    members: new Map([['s-me', member('s-me')]]),
  } as unknown as CloneStateView & {
    cats: Map<string, object>;
    members: Map<string, CloneMemberView>;
  };
  const mine = { self: null, ack: null, identities: null, result: null };
  const handle: CloneRoomHandle = {
    code,
    sessionId: 's-me',
    state,
    mine: mine as CloneRoomHandle['mine'],
    status: 'connected',
    sendInput: () => 0,
    send: vi.fn(),
    onEvent: (type, cb) => {
      events.set(type, cb as (payload: never) => void);
      return () => events.delete(type);
    },
    onPatch: (cb) => {
      patches.add(cb);
      return () => patches.delete(cb);
    },
    onStatus: (cb) => {
      statuses.add(cb);
      return () => statuses.delete(cb);
    },
    sample: () => null,
    leave: vi.fn(() => Promise.resolve()),
  };
  return {
    handle,
    state,
    mine: mine as { self: CloneServerMessages['self'] | null },
    patch(next: Partial<CloneStateView> = {}) {
      Object.assign(state, next);
      for (const cb of patches) cb();
    },
    event<K extends keyof CloneServerMessages>(type: K, payload: CloneServerMessages[K]) {
      events.get(type)?.(payload as never);
    },
    status(s: ConnectionStatus, r?: CloseReason) {
      for (const cb of statuses) cb(s, r);
    },
  };
}

const result = (matchId: string, coin = 3): CloneServerMessages['result'] => ({
  matchId,
  way: 'last',
  winner: 's-me',
  coin,
  players: [{ member: 's-me', nickname: '지은', cat: 'c1', wins: 1 }],
});

function villageHandle(opts: JoinOptions): RoomHandle {
  return {
    kind: opts.kind,
    map: opts.map,
    code: opts.code ?? null,
    home: null,
    sessionId: 'v-me',
    mySeat: '',
    sittingDown: false,
    state: {
      players: new Map(),
      cat: undefined,
      decorations: [],
      revealed: false,
      channelLabel: '',
    },
    status: 'connected',
    send: () => undefined,
    onEvent: () => () => undefined,
    on: () => () => undefined,
    onStatus: () => () => undefined,
    setLocalPose: () => undefined,
    sample: () => null,
    sampleCat: () => null,
    leave: vi.fn(() => Promise.resolve()),
  };
}

const coin = () => useProgressStore.getState().progress!.coin;
const view = () => cloneViewOf(useCloneStore.getState());

async function entered() {
  const room = fakeClone();
  mocks.joinClone.mockResolvedValueOnce(room.handle);
  await enterClone('ABC234');
  return room;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  mocks.joinClone.mockReset();
  mocks.joinVillage.mockReset();
  mocks.joinVillage.mockImplementation((o: JoinOptions) => Promise.resolve(villageHandle(o)));
  mocks.createCloneScene.mockReset();
  mocks.disposed.mockReset();
  mocks.createCloneScene.mockImplementation(() =>
    Promise.resolve({
      act: vi.fn(),
      setRun: vi.fn(),
      watchNext: vi.fn(),
      watchFree: vi.fn(),
      dispose: mocks.disposed,
    }),
  );
  useProgressStore.setState({ progress: createProgress('p-1', ' 지은 ', 'female', 1) });
  useSessionStore.setState({ screen: 'lobby', room: null, settingsOpen: false });
});

afterEach(async () => {
  vi.useRealTimers();
  await leaveClone();
  await leaveRoom();
});

describe('분신 씅질이 저장소', () => {
  test('마을에서 들어가면 마을을 먼저 나오고, 마을로 나가면 같은 마을의 아치 앞으로 돌아간다', async () => {
    await enterRoom({ kind: 'friend', map: 'parkseung', code: 'ABC234' });
    const village = (await mocks.joinVillage.mock.results[0]!.value) as RoomHandle;
    const room = await entered();
    expect(village.leave).toHaveBeenCalled();
    expect(mocks.joinClone).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'ABC234', playerId: 'p-1', nickname: '지은' }),
    );
    expect(useSessionStore.getState().screen).toBe('clone');
    expect(useCloneStore.getState()).toMatchObject({ stage: 'joined', code: 'ABC234' });

    await leaveClone();
    expect(room.handle.leave).toHaveBeenCalled();
    expect(mocks.joinVillage).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'friend', map: 'parkseung', code: 'ABC234' }),
    );
    expect(useSessionStore.getState().screen).toBe('sandbox');
    expect(useCloneStore.getState().stage).toBe('idle');
  });

  test('못 들어가면 이유를 두고, 마을도 못 가면 로비로', async () => {
    mocks.joinClone.mockRejectedValueOnce(new Error('VILLAGE_FULL'));
    await enterClone('ABC234');
    expect(useCloneStore.getState()).toMatchObject({ stage: 'failed', problem: 'VILLAGE_FULL' });
    mocks.joinVillage.mockRejectedValueOnce(new Error('NETWORK'));
    await leaveClone();
    expect(useSessionStore.getState().screen).toBe('lobby');
  });

  test('들어가는 중에 나가면 늦게 붙은 게임 자리를 버린 뒤 마을로 간다', async () => {
    const room = fakeClone();
    let resolve!: (h: CloneRoomHandle) => void;
    mocks.joinClone.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const entering = enterClone('ABC234');
    await vi.waitFor(() => expect(mocks.joinClone).toHaveBeenCalled());
    vi.useFakeTimers();
    const leaving = leaveClone();
    // 답이 아무리 늦어도 붙는 중인 게임 자리보다 먼저 마을에 들어가지 않는다
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.joinVillage).not.toHaveBeenCalled();
    vi.useRealTimers();
    resolve(room.handle);
    await Promise.all([entering, leaving]);
    expect(room.handle.leave).toHaveBeenCalled();
    expect(useCloneStore.getState().stage).toBe('idle');
    expect(useSessionStore.getState().screen).toBe('sandbox');
  });

  test('판이 시작하면 장면을 한 번 만들고 대기실로 돌아가면 해제한다', async () => {
    const room = await entered();
    room.state.members.set('s-me', member('s-me', 'playing'));
    room.patch({ phase: 'playing', matchId: 'm1', tick: -40 });
    expect(view()).toBe('game');
    expect(useCloneStore.getState().countdown).toBe(3);
    room.patch({ tick: 0 });
    expect(useCloneStore.getState().countdown).toBe(0);
    await vi.waitFor(() => expect(useCloneStore.getState().scene).toBe('ready'));
    expect(mocks.createCloneScene).toHaveBeenCalledOnce();

    room.mine.self = { matchId: 'm1', cat: 'c1', eaten: [2], out: false };
    room.state.cats.set('c1', { id: 'c1', x: 0, z: 0, ry: 0, action: 'stun' });
    room.patch({ tick: 100 });
    expect(useCloneStore.getState()).toMatchObject({ eaten: 1, doing: 'stun', countdown: null });

    room.patch({ phase: 'lobby' });
    expect(view()).toBe('lobby');
    expect(mocks.disposed).toHaveBeenCalledOnce();
  });

  test('북어 알림은 그릇마다 정해진 시간만 떠 있고, 판이 끝나면 거둔다', async () => {
    const show = CLONE_TUNING.bugeo.noticeShowMs;
    const noticed = () => useCloneStore.getState().noticed;
    const room = await entered();
    room.patch({ phase: 'playing', matchId: 'm1', map: 'cloneLiving' });
    await vi.waitFor(() => expect(useCloneStore.getState().scene).toBe('ready'));
    vi.useFakeTimers();
    room.event('bugeo', { bowl: 2 });
    await vi.advanceTimersByTimeAsync(show / 2);
    room.event('bugeo', { bowl: 0 });
    expect(noticed()).toEqual([0, 2]);
    // 같은 그릇이 또 오면 두 줄이 되지 않고 시간만 새로 센다
    room.event('bugeo', { bowl: 2 });
    await vi.advanceTimersByTimeAsync(show / 2);
    expect(noticed()).toEqual([2, 0]);
    await vi.advanceTimersByTimeAsync(show / 2);
    expect(noticed()).toEqual([]);

    room.event('bugeo', { bowl: 1 });
    room.patch({ phase: 'result' });
    expect(noticed()).toEqual([]);
    room.patch({ phase: 'playing', matchId: 'm2' });
    room.event('bugeo', { bowl: 1 });
    // 앞 판에서 걸어 둔 타이머가 새 판의 알림을 일찍 거두지 않는다
    await vi.advanceTimersByTimeAsync(show - 1);
    expect(noticed()).toEqual([1]);
  });

  test('결과는 연출 뒤에 띄우고, 코인은 다시 와도·다시 들어와도 판마다 한 번만', async () => {
    const room = await entered();
    room.patch({ phase: 'playing', matchId: 'm1' });
    await vi.waitFor(() => expect(useCloneStore.getState().scene).toBe('ready'));
    const before = coin();

    vi.useFakeTimers();
    room.patch({ phase: 'result' });
    expect(view()).toBe('game');
    room.event('result', result('m1'));
    room.event('result', result('m1'));
    expect(coin()).toBe(before + 3);
    expect(view()).toBe('game');
    await vi.advanceTimersByTimeAsync(CLONE_TUNING.vanish.residentMs);
    expect(view()).toBe('result');
    expect(mocks.disposed).not.toHaveBeenCalled();
    vi.useRealTimers();

    cloneAgain();
    expect(room.handle.send).toHaveBeenCalledWith('again', {});
    expect(view()).toBe('lobby');
    expect(mocks.disposed).toHaveBeenCalledOnce();
    room.event('result', result('m1'));
    expect(view()).toBe('lobby');

    // 새로고침·재접속: 새 접속에 같은 결과가 다시 온다. 장면 없이 온 사람은 바로 본다
    const again = await entered();
    again.patch({ phase: 'result', matchId: 'm1' });
    again.event('result', result('m1'));
    expect(view()).toBe('result');
    expect(coin()).toBe(before + 3);
    // 새로 받은 것이 아니므로 카드에 코인을 다시 띄우지 않는다
    expect(useCloneStore.getState().result?.coin).toBe(0);
    expect(useProgressStore.getState().progress?.cloneMatchPaid).toBe('m1');
    // 다음 판의 것은 또 받는다
    again.patch({ phase: 'playing', matchId: 'm2' });
    expect(useCloneStore.getState().result).toBeNull();
    again.event('result', result('m2'));
    expect(coin()).toBe(before + 6);
  });

  test('결과 없이 판이 사라지면(서버 재시작) 대기실에서 알리고, 새 판이 시작하면 지운다', async () => {
    const room = await entered();
    room.patch({ phase: 'playing', matchId: 'm1' });
    expect(useCloneStore.getState().interrupted).toBe(false);
    room.patch({ phase: 'lobby', matchId: '' });
    expect(view()).toBe('lobby');
    expect(useCloneStore.getState().interrupted).toBe(true);
    room.patch({ phase: 'playing', matchId: 'm2' });
    expect(useCloneStore.getState().interrupted).toBe(false);
    // 결과를 거쳐 돌아온 것은 끊긴 것이 아니다
    room.patch({ phase: 'result' });
    room.patch({ phase: 'lobby' });
    expect(useCloneStore.getState().interrupted).toBe(false);
  });

  test('연결이 끊겨 닫히면 이유를 안내하고 장면을 해제한다', async () => {
    const room = await entered();
    room.patch({ phase: 'playing', matchId: 'm1' });
    await vi.waitFor(() => expect(useCloneStore.getState().scene).toBe('ready'));
    room.status('reconnecting');
    expect(useCloneStore.getState().connection).toBe('reconnecting');
    room.status('closed', 'lost');
    expect(useCloneStore.getState()).toMatchObject({ stage: 'failed', problem: 'lost' });
    expect(mocks.disposed).toHaveBeenCalledOnce();
  });

  test('새로고침 직전의 게임 방으로만 돌아간다', async () => {
    expect(resumeClone()).toBe(false);
    const room = fakeClone();
    mocks.joinClone.mockResolvedValueOnce(room.handle);
    sessionStorage.setItem(
      CLONE_TOKEN_KEY,
      JSON.stringify({ token: 't', code: 'ABC234', playerId: 'p-1', savedAt: Date.now() }),
    );
    expect(resumeClone()).toBe(true);
    // 개발 모드의 이중 effect: 두 번째에도 마을 복귀를 막는다
    expect(resumeClone()).toBe(true);
    await vi.waitFor(() => expect(useCloneStore.getState().stage).toBe('joined'));
    expect(mocks.joinClone).toHaveBeenCalledOnce();
  });

  test('유예가 지난 뒤에 새로고침했으면 그 마을의 아치 앞으로 간다', async () => {
    mocks.joinVillage.mockRejectedValueOnce(new Error('NETWORK'));
    sessionStorage.setItem(
      CLONE_TOKEN_KEY,
      JSON.stringify({ token: 't', code: 'ABC234', playerId: 'p-1', savedAt: Date.now() - 21_000 }),
    );
    expect(resumeClone()).toBe(true);
    await vi.waitFor(() =>
      expect(mocks.joinVillage).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'ABC234', map: 'parkseung', fromClone: true }),
      ),
    );
    expect(mocks.joinClone).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(CLONE_TOKEN_KEY)).toBeNull();
    await vi.waitFor(() => expect(useSessionStore.getState().screen).toBe('lobby'));
  });
});
