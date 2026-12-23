import { createProgress, DEFAULT_HOME_STYLE, DEFAULT_OUTFIT, type JoinOptions } from '@psv/shared';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { RoomHandle } from '@/net/room';
import { takeCatToasts } from './cat';
import {
  applyStyle,
  enterHome,
  leaveHome,
  purchase,
  putAwaySelected,
  rotateSelected,
  setEditing,
  takeOut,
  toggleRoomLight,
  useHomeStore,
} from './home';
import { useProgressStore } from './progress';
import { enterRoom, leaveRoom, useRoomStore } from './room';

const net = vi.hoisted(() => ({
  failure: 'NETWORK',
  joinVillage: vi.fn(),
  sent: [] as [string, unknown][],
}));

vi.mock('@/net/room', () => ({
  joinVillage: net.joinVillage,
  joinFailureOf: () => net.failure,
}));
// 3D 씬은 이 테스트의 관심 밖이다: 만들기를 끝내지 않는다
vi.mock('@/render/sandbox/sandboxScene', () => ({
  preloadSandbox: vi.fn(() => Promise.resolve()),
  createSandbox: vi.fn(() => new Promise(() => undefined)),
}));
vi.mock('@/persistence/backupSync', () => ({
  scheduleBackup: vi.fn(),
  cancelPendingBackup: vi.fn(),
  onBackupSaved: vi.fn(() => () => undefined),
  installBackupOnHide: vi.fn(() => () => undefined),
}));

const statusListeners = new Set<Parameters<RoomHandle['onStatus']>[0]>();
const changeListeners = new Map<string, (value: never) => void>();

function fakeHandle(opts: JoinOptions): RoomHandle {
  return {
    kind: opts.kind,
    map: opts.map,
    code: opts.code ?? null,
    home: opts.home ?? null,
    sessionId: 's-me',
    mySeat: '',
    state: {
      players: new Map(),
      cat: undefined,
      decorations: [],
      revealed: false,
      channelLabel: '',
    },
    status: 'connected',
    send: (type, payload) => net.sent.push([type, payload]),
    onEvent: () => () => undefined,
    on: (event, cb) => {
      changeListeners.set(event, cb as (value: never) => void);
      return () => changeListeners.delete(event);
    },
    onStatus: (cb) => {
      statusListeners.add(cb);
      return () => statusListeners.delete(cb);
    },
    setLocalPose: () => undefined,
    sample: () => null,
    sampleCat: () => null,
    leave: () => {
      for (const cb of [...statusListeners]) cb('closed', 'left');
      return Promise.resolve();
    },
  };
}

beforeEach(() => {
  net.sent = [];
  statusListeners.clear();
  changeListeners.clear();
  net.joinVillage.mockReset();
  net.joinVillage.mockImplementation((opts: JoinOptions) => Promise.resolve(fakeHandle(opts)));
  useProgressStore.setState({
    progress: createProgress('p-1', '고양이집사', 'female', 1),
  });
});

afterEach(async () => {
  await leaveRoom();
});

describe('방 안에서 프로필 알리기', () => {
  test('성별을 바꾸면 새 성별을 profile로 보내고, 다시 들어갈 때도 새 성별로 입장한다', async () => {
    expect(await enterRoom({ kind: 'public', map: 'parkseung' })).toBe(null);
    expect((net.joinVillage.mock.calls[0]?.[0] as JoinOptions).gender).toBe('female');
    net.sent = [];

    useProgressStore.getState().update((p) => ({ ...p, gender: 'male' }));
    expect(net.sent).toEqual([['profile', { outfit: DEFAULT_OUTFIT, level: 1, gender: 'male' }]]);

    await leaveRoom();
    await enterRoom({ kind: 'public', map: 'parkseung' });
    expect((net.joinVillage.mock.calls[1]?.[0] as JoinOptions).gender).toBe('male');
  });

  test('옷이 바뀌면 지금 성별과 함께 보내고, 상관없는 변화(북어 개수 그대로 0 이상)는 보내지 않는다', async () => {
    await enterRoom({ kind: 'public', map: 'parkseung' });
    net.sent = [];
    useProgressStore.getState().update((p) => ({ ...p, churu: p.churu + 1 }));
    expect(net.sent).toEqual([]);
    const outfit = { ...DEFAULT_OUTFIT, top: 'top_short_white' };
    useProgressStore.getState().update((p) => ({ ...p, outfit }));
    expect(net.sent).toEqual([['profile', { outfit, level: 1, gender: 'female' }]]);
  });

  test('붙자마자 지금 단계·옷·성별을 보낸다(재접속한 자리는 서버가 옛 값을 들고 있다)', async () => {
    useProgressStore.getState().update((p) => ({ ...p, affinityPoints: 850 }));
    await enterRoom({ kind: 'public', map: 'parkseung' });
    expect(net.sent).toEqual([['profile', { outfit: DEFAULT_OUTFIT, level: 7, gender: 'female' }]]);
  });

  test('끊겼다가 다시 붙으면 그사이 바뀐 단계를 다시 보낸다', async () => {
    await enterRoom({ kind: 'public', map: 'parkseung' });
    for (const cb of [...statusListeners]) cb('reconnecting');
    useProgressStore.getState().update((p) => ({ ...p, affinityPoints: 850 }));
    net.sent = [];
    for (const cb of [...statusListeners]) cb('connected');
    expect(net.sent).toEqual([['profile', { outfit: DEFAULT_OUTFIT, level: 7, gender: 'female' }]]);
  });
});

describe('마을 요약', () => {
  test('장식 수는 방이 알려 주는 대로 갱신되고, 나가면 0으로 돌아간다', async () => {
    await enterRoom({ kind: 'public', map: 'parkseung' });
    expect(useRoomStore.getState().decorationCount).toBe(0);
    changeListeners.get('decorations')?.(['deco_0', 'deco_1', 'deco_2'] as never);
    expect(useRoomStore.getState().decorationCount).toBe(3);
    await leaveRoom();
    expect(useRoomStore.getState().decorationCount).toBe(0);
  });

  test('101동 입장 옵션에 반전 기록(revealSeen)을 싣지 않는다', async () => {
    useProgressStore.getState().update((p) => ({ ...p, revealSeen: ['ABC234'] }));
    await enterRoom({ kind: 'public', map: 'dong101' });
    expect(net.joinVillage.mock.calls[0]?.[0]).not.toHaveProperty('revealSeen');
  });
});

describe('마이룸', () => {
  const friend101 = { kind: 'friend', map: 'dong101', code: 'ABC234' } as const;
  const OTHER = '0123456789abcdef';
  const layouts = () => net.sent.filter(([type]) => type === 'homeLayout').map(([, p]) => p);
  const own = (...ids: string[]) =>
    useProgressStore.getState().update((p) => ({ ...p, ownedItems: [...p.ownedItems, ...ids] }));
  const joins = () => net.joinVillage.mock.calls.map(([o]) => o as JoinOptions);

  test('101동에서 내 집에 들어가면 주인으로서 배치를 보내고, 나오면 101동으로 돌아간다', async () => {
    own('furn_chair');
    const chair = { id: 'furn_chair', x: 1, z: 1, rot: 0 } as const;
    // 가지지 않은 가구는 보내지 않는다
    const layout = [chair, { id: 'furn_bed', x: 4, z: 1, rot: 0 } as const];
    useProgressStore.getState().update((p) => ({ ...p, homeLayout: layout }));
    await enterRoom(friend101);
    await enterHome();
    expect(joins()[1]).toMatchObject({ map: 'myroom', kind: 'friend', code: 'ABC234' });
    expect(joins()[1]).not.toHaveProperty('home');
    expect(useHomeStore.getState()).toMatchObject({ entering: false, room: { mine: true } });
    expect(layouts()).toEqual([{ layout: [chair], style: DEFAULT_HOME_STYLE }]);

    // 다시 붙으면 한 번 더 보낸다
    for (const cb of [...statusListeners]) cb('connected');
    expect(layouts()).toHaveLength(2);

    leaveHome();
    await vi.waitFor(() => expect(useRoomStore.getState().mapId).toBe('dong101'));
    expect(useHomeStore.getState().room).toBeNull();
  });

  test('이웃 집은 homeId로 들어가고, 서버가 나를 주인이라고 하기 전에는 꾸밀 수 없다', async () => {
    await enterRoom(friend101);
    await enterHome(OTHER);
    expect(joins()[1]).toMatchObject({ map: 'myroom', home: OTHER });
    setEditing(true);
    expect(useHomeStore.getState()).toMatchObject({ editing: false, room: { mine: false } });
    expect(layouts()).toEqual([]);
    changeListeners.get('homeOwner')?.('s-me' as never);
    expect(useHomeStore.getState().room?.mine).toBe(true);
    expect(layouts()).toHaveLength(1);
  });

  test('없는 집이면 101동으로 돌아오고 이유를 알린다', async () => {
    await enterRoom(friend101);
    takeCatToasts();
    net.failure = 'NO_HOME';
    net.joinVillage.mockRejectedValueOnce(new Error('NO_HOME'));
    await enterHome(OTHER);
    net.failure = 'NETWORK';
    expect(useRoomStore.getState()).toMatchObject({ mapId: 'dong101', status: 'connected' });
    expect(takeCatToasts().map((t) => t.text)).toEqual(['그 집을 찾지 못했어요']);
    expect(useHomeStore.getState()).toMatchObject({ entering: false, room: null });
  });

  test('공개 채널 101동에서는 집에 들어가지 않는다', async () => {
    await enterRoom({ kind: 'public', map: 'dong101' });
    await enterHome();
    expect(net.joinVillage).toHaveBeenCalledTimes(1);
  });

  test('사고, 꺼내 놓고, 돌리고, 치운다. 잇달아 바꾸면 마지막 배치를 묶어 보낸다', async () => {
    useProgressStore.getState().update((p) => ({ ...p, coin: 16 }));
    await enterRoom(friend101);
    await enterHome();
    setEditing(true);
    expect(takeOut('furn_sofa')).toBe(false);
    expect(purchase('furn_sofa')).toBeNull();
    expect(purchase('furn_sofa')).toBe('ALREADY_OWNED');
    expect(purchase('furn_bed')).toBe('NOT_ENOUGH_COIN');
    expect(useProgressStore.getState().progress?.coin).toBe(0);
    net.sent = [];

    expect(takeOut('furn_sofa')).toBe(true);
    expect(useHomeStore.getState().selectedId).toBe('furn_sofa');
    expect(rotateSelected()).toBe(true);
    expect(useProgressStore.getState().progress?.homeLayout).toMatchObject([
      { id: 'furn_sofa', rot: 1 },
    ]);
    putAwaySelected();
    expect(useProgressStore.getState().progress).toMatchObject({ homeLayout: [] });
    expect(useProgressStore.getState().progress?.ownedItems).toContain('furn_sofa');
    expect(layouts()).toEqual([]);
    await vi.waitFor(() => expect(layouts()).toEqual([{ layout: [], style: DEFAULT_HOME_STYLE }]));

    setEditing(false);
    expect(useHomeStore.getState()).toMatchObject({ editing: false, selectedId: null });
  });

  test('벽지는 사자마자 바르고 배치와 함께 보낸다. 가지지 않은 것은 못 바른다', async () => {
    useProgressStore.getState().update((p) => ({ ...p, coin: 8 }));
    await enterRoom(friend101);
    await enterHome();
    net.sent = [];
    expect(applyStyle('wall_mint')).toBe(false);
    expect(purchase('wall_mint')).toBeNull();
    const style = { wall: 'wall_mint', floor: 'floor_wood' };
    expect(useProgressStore.getState().progress).toMatchObject({ coin: 0, homeStyle: style });
    await vi.waitFor(() => expect(layouts()).toEqual([{ layout: [], style }]));
    expect(applyStyle('wall_pink')).toBe(true);
    expect(useProgressStore.getState().progress?.homeStyle).toEqual(DEFAULT_HOME_STYLE);
  });

  test('손님도 방 불을 켜고 끈다', async () => {
    await enterRoom(friend101);
    await enterHome(OTHER);
    toggleRoomLight();
    expect(net.sent.at(-1)).toEqual(['switchLight', { id: 'room', on: false }]);
    changeListeners.get('lightsOff')?.(['room'] as never);
    expect(useHomeStore.getState().roomLightOn).toBe(false);
  });

  test.each([
    ['101동으로 나가도', leaveHome],
    ['로비로 나가도', () => void leaveRoom()],
  ])('배치를 바꾸자마자 %s 떠나기 전에 마지막 배치를 보낸다', async (_name, leave) => {
    own('furn_chair');
    await enterRoom(friend101);
    await enterHome();
    net.sent = [];
    takeOut('furn_chair');
    expect(layouts()).toEqual([]);
    // 닫힌 방에는 보낼 수 없으므로 퇴장보다 먼저 나갔는지 본다
    let sentBeforeClose = 0;
    statusListeners.add((status) => {
      if (status === 'closed') sentBeforeClose = layouts().length;
    });
    leave();
    expect(layouts()).toMatchObject([{ layout: [{ id: 'furn_chair' }] }]);
    expect(sentBeforeClose).toBe(1);
    await vi.waitFor(() => expect(useHomeStore.getState().room).toBeNull());
  });
});
