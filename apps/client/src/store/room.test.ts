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
import { useSandboxHud } from './hud';
import { useProgressStore } from './progress';
import { enterRoom, leaveRoom, travelToMap, useRoomStore } from './room';
import { useSessionStore } from './session';

const net = vi.hoisted(() => ({
  failure: 'NETWORK',
  joinVillage: vi.fn(),
  createSandbox: vi.fn((): Promise<unknown> => new Promise(() => undefined)),
  sent: [] as [string, unknown][],
}));

vi.mock('@/net/room', () => ({
  joinVillage: net.joinVillage,
  joinFailureOf: () => net.failure,
}));
// 3D 씬은 대부분의 테스트에서 관심 밖이다: 만들기를 끝내지 않는다
vi.mock('@/render/sandbox/sandboxScene', () => ({
  preloadSandbox: vi.fn(() => Promise.resolve()),
  createSandbox: net.createSandbox,
}));
vi.mock('@/persistence/backupSync', () => ({
  scheduleBackup: vi.fn(),
  cancelPendingBackup: vi.fn(),
  onBackupSaved: vi.fn(() => () => undefined),
  installBackupOnHide: vi.fn(() => () => undefined),
}));

const statusListeners = new Set<Parameters<RoomHandle['onStatus']>[0]>();
const changeListeners = new Map<string, (value: never) => void>();
const eventListeners = new Map<string, (payload: never) => void>();

function fakeHandle(opts: JoinOptions): RoomHandle {
  return {
    kind: opts.kind,
    map: opts.map,
    code: opts.code ?? null,
    home: opts.home ?? null,
    sessionId: 's-me',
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
    send: (type, payload) => net.sent.push([type, payload]),
    onEvent: (type, cb) => {
      eventListeners.set(type, cb as (payload: never) => void);
      return () => eventListeners.delete(type);
    },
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

describe('맵 옮기기', () => {
  const joins = () => net.joinVillage.mock.calls.map(([o]) => o as JoinOptions);
  const arrived = (map: string) =>
    vi.waitFor(() =>
      expect(useRoomStore.getState()).toMatchObject({ mapId: map, status: 'connected' }),
    );

  test('떠나온 맵을 알리고, 로비에서 들어올 때는 알리지 않는다', async () => {
    await enterRoom({ kind: 'friend', map: 'parkseung', code: 'ABC234' });
    expect(joins()[0]).not.toHaveProperty('fromMap');
    travelToMap('xmas');
    await arrived('xmas');
    expect(joins()[1]).toMatchObject({ map: 'xmas', code: 'ABC234', fromMap: 'parkseung' });
  });

  test('못 가면 쓰려던 포털 앞으로 돌아온다', async () => {
    await enterRoom({ kind: 'public', map: 'parkseung' });
    net.joinVillage.mockRejectedValueOnce(new Error('NETWORK'));
    travelToMap('dong101');
    await vi.waitFor(() => expect(joins()).toHaveLength(3));
    await arrived('parkseung');
    expect(joins()[2]).toMatchObject({ map: 'parkseung', fromMap: 'dong101' });
    takeCatToasts();
  });
});

describe('크리스마스 마을', () => {
  test('이벤트가 끝나면 같은 마을의 박승마을로 돌아가고 이유를 알린다', async () => {
    await enterRoom({ kind: 'friend', map: 'xmas', code: 'ABC234' });
    eventListeners.get('eventEnded')?.({} as never);
    await vi.waitFor(() =>
      expect(useRoomStore.getState()).toMatchObject({
        mapId: 'parkseung',
        code: 'ABC234',
        status: 'connected',
      }),
    );
    expect(takeCatToasts().map((t) => t.text)).toEqual([
      '크리스마스 이벤트가 끝나서 박승마을로 돌아왔어요',
    ]);
  });

  test('옷장을 보는 중에 끝나면 옷장은 그대로 두고 방만 바꾼다. 닫으면 박승마을이 나온다', async () => {
    await enterRoom({ kind: 'friend', map: 'xmas', code: 'ABC234' });
    await vi.waitFor(() => expect(net.createSandbox).toHaveBeenCalled());
    useSessionStore.getState().openWardrobe();
    net.createSandbox.mockClear();
    eventListeners.get('eventEnded')?.({} as never);
    await vi.waitFor(() => expect(useRoomStore.getState().mapId).toBe('parkseung'));
    expect(useSessionStore.getState()).toMatchObject({
      screen: 'wardrobe',
      room: { mapId: 'parkseung', villageCode: 'ABC234' },
    });
    await Promise.resolve();
    expect(net.createSandbox).not.toHaveBeenCalled();
    useSessionStore.getState().closeWardrobe();
    expect(useSessionStore.getState().screen).toBe('sandbox');
    await vi.waitFor(() => expect(net.createSandbox).toHaveBeenCalledTimes(1));
    expect(takeCatToasts()).toHaveLength(1);
  });

  test('박승마을이 꽉 차서 못 돌아가면 로비가 연결 끊김이 아니라 이벤트가 끝났다고 안내한다', async () => {
    await enterRoom({ kind: 'friend', map: 'xmas', code: 'ABC234' });
    net.joinVillage.mockRejectedValue(new Error('full'));
    net.failure = 'VILLAGE_FULL';
    eventListeners.get('eventEnded')?.({} as never);
    await vi.waitFor(() => expect(useSessionStore.getState().screen).toBe('lobby'));
    expect(useRoomStore.getState().closeReason).toBe('eventEnded');
    net.failure = 'NETWORK';
  });

  test('돌아가기 전에 방이 닫히면 로비가 이벤트가 끝났다고 안내한다', async () => {
    await enterRoom({ kind: 'public', map: 'xmas' });
    for (const cb of [...statusListeners]) cb('closed', 'eventEnded');
    expect(useRoomStore.getState().closeReason).toBe('eventEnded');
    expect(useSessionStore.getState().screen).toBe('lobby');
  });
});

describe('마이룸', () => {
  const village = { kind: 'friend', map: 'parkseung', code: 'ABC234' } as const;
  const OTHER = '0123456789abcdef';
  const MINE = 'fedcba9876543210';
  const arrived = (map: string) =>
    vi.waitFor(() =>
      expect(useRoomStore.getState()).toMatchObject({ mapId: map, status: 'connected' }),
    );
  const visit = async (homeId?: string) => {
    enterHome(homeId);
    await arrived('myroom');
  };
  const layouts = () => net.sent.filter(([type]) => type === 'homeLayout').map(([, p]) => p);
  const own = (...ids: string[]) =>
    useProgressStore.getState().update((p) => ({ ...p, ownedItems: [...p.ownedItems, ...ids] }));
  const joins = () => net.joinVillage.mock.calls.map(([o]) => o as JoinOptions);

  test('마을에서 내 집에 들어가면 주인으로서 배치를 보내고, 나오면 그 집 문 앞으로 돌아간다', async () => {
    own('furn_chair');
    const chair = { id: 'furn_chair', x: 1, z: 1, rot: 0 } as const;
    // 가지지 않은 가구는 보내지 않는다
    const layout = [chair, { id: 'furn_bed', x: 4, z: 1, rot: 0 } as const];
    useProgressStore.getState().update((p) => ({ ...p, homeLayout: layout }));
    await enterRoom(village);
    await visit();
    expect(joins()[1]).toMatchObject({ map: 'myroom', kind: 'friend', code: 'ABC234' });
    expect(joins()[1]).not.toHaveProperty('home');
    expect(useHomeStore.getState()).toMatchObject({ room: { mine: true } });
    expect(layouts()).toEqual([{ layout: [chair], style: DEFAULT_HOME_STYLE }]);

    // 다시 붙으면 한 번 더 보낸다
    for (const cb of [...statusListeners]) cb('connected');
    expect(layouts()).toHaveLength(2);

    changeListeners.get('homeId')?.(MINE as never);
    leaveHome();
    await arrived('parkseung');
    expect(joins()[2]).toMatchObject({ map: 'parkseung', code: 'ABC234', fromHome: MINE });
    expect(joins()[2]).not.toHaveProperty('home');
    expect(useHomeStore.getState().room).toBeNull();
  });

  test('집 안에서 새로고침해 바로 들어왔어도 그 집 문 앞으로 나온다', async () => {
    await enterRoom({ ...village, map: 'myroom', home: OTHER });
    changeListeners.get('homeId')?.(OTHER as never);
    leaveHome();
    await arrived('parkseung');
    expect(joins()[1]).toMatchObject({ map: 'parkseung', fromHome: OTHER });
  });

  test('이웃 집은 homeId로 들어가고, 서버가 나를 주인이라고 하기 전에는 꾸밀 수 없다', async () => {
    await enterRoom(village);
    await visit(OTHER);
    expect(joins()[1]).toMatchObject({ map: 'myroom', home: OTHER });
    setEditing(true);
    expect(useHomeStore.getState()).toMatchObject({ editing: false, room: { mine: false } });
    expect(layouts()).toEqual([]);
    changeListeners.get('homeOwner')?.('s-me' as never);
    expect(useHomeStore.getState().room?.mine).toBe(true);
    expect(layouts()).toHaveLength(1);
  });

  test.each([
    ['NO_HOME', '그 집을 찾지 못했어요'],
    ['VILLAGE_FULL', '그 집이 꽉 찼어요. 잠시 뒤 다시 와 주세요'],
    ['NETWORK', '가지 못했어요. 잠시 뒤 다시 해 주세요'],
  ])('%s로 못 들어가면 서 있던 문 앞으로 돌아오고 이유를 알린다', async (reason, text) => {
    await enterRoom(village);
    takeCatToasts();
    net.failure = reason;
    net.joinVillage.mockRejectedValueOnce(new Error(reason));
    enterHome(OTHER);
    await vi.waitFor(() => expect(joins()).toHaveLength(3));
    await arrived('parkseung');
    net.failure = 'NETWORK';
    expect(joins()[2]).toMatchObject({ map: 'parkseung', fromHome: OTHER });
    expect(takeCatToasts().map((t) => t.text)).toEqual([text]);
    expect(useHomeStore.getState().room).toBeNull();
  });

  test.each([
    ['공개 채널', { kind: 'public', map: 'parkseung' }],
    ['101동', { ...village, map: 'dong101' }],
  ] as const)('%s에서는 집에 들어가지 않는다', async (_name, req) => {
    await enterRoom(req);
    enterHome();
    expect(net.joinVillage).toHaveBeenCalledTimes(1);
    expect(useRoomStore.getState().mapId).toBe(req.map);
  });

  test('사고, 꺼내 놓고, 돌리고, 치운다. 잇달아 바꾸면 마지막 배치를 묶어 보낸다', async () => {
    useProgressStore.getState().update((p) => ({ ...p, coin: 16 }));
    await enterRoom(village);
    await visit();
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
    await enterRoom(village);
    await visit();
    net.sent = [];
    expect(applyStyle('wall_mint')).toBe(false);
    expect(purchase('wall_mint')).toBeNull();
    const style = { wall: 'wall_mint', floor: 'floor_wood', frame: 'frame_none' };
    expect(useProgressStore.getState().progress).toMatchObject({ coin: 0, homeStyle: style });
    await vi.waitFor(() => expect(layouts()).toEqual([{ layout: [], style }]));
    expect(applyStyle('wall_pink')).toBe(true);
    expect(useProgressStore.getState().progress?.homeStyle).toEqual(DEFAULT_HOME_STYLE);
  });

  test('손님도 방 불을 켜고 끈다', async () => {
    await enterRoom(village);
    await visit(OTHER);
    toggleRoomLight();
    expect(net.sent.at(-1)).toEqual(['switchLight', { id: 'room', on: false }]);
    changeListeners.get('lightsOff')?.(['room'] as never);
    expect(useHomeStore.getState().roomLightOn).toBe(false);
  });

  test.each([
    ['마을로 나가도', leaveHome],
    ['로비로 나가도', () => void leaveRoom()],
  ])('배치를 바꾸자마자 %s 떠나기 전에 마지막 배치를 보낸다', async (_name, leave) => {
    own('furn_chair');
    await enterRoom(village);
    await visit();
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

describe('맵을 옮기는 중에 나가기', () => {
  const friend = { kind: 'friend', map: 'parkseung', code: 'ABC234' } as const;
  const scenes: { dispose: ReturnType<typeof vi.fn> }[] = [];
  /** 부르는 것은 무엇이든 받는 가짜 씬 */
  const fakeScene = () => {
    const scene = { dispose: vi.fn() };
    scenes.push(scene);
    return new Proxy(scene, {
      get: (t, key) =>
        key === 'then' ? undefined : key === 'dispose' ? t.dispose : () => undefined,
    });
  };
  const ready = () => vi.waitFor(() => expect(useSandboxHud.getState().scene).toBe('ready'));

  beforeEach(() => {
    scenes.length = 0;
    net.createSandbox.mockImplementation(() => Promise.resolve(fakeScene()));
  });
  afterEach(() => net.createSandbox.mockImplementation(() => new Promise(() => undefined)));

  test('남아 있던 씬을 해제하고, 늦게 이어진 방도 끊는다', async () => {
    await enterRoom(friend);
    await ready();
    let arrive = () => undefined as void;
    const left = vi.fn(() => Promise.resolve());
    net.joinVillage.mockImplementationOnce(
      (opts: JoinOptions) =>
        new Promise((resolve) => (arrive = () => resolve({ ...fakeHandle(opts), leave: left }))),
    );
    enterHome();
    await vi.waitFor(() => expect(net.joinVillage).toHaveBeenCalledTimes(2));
    // 옮기는 동안에는 옛 씬을 그대로 보인다
    expect(scenes[0]?.dispose).not.toHaveBeenCalled();
    expect(useSandboxHud.getState().travel).toBe('myroom');

    await leaveRoom();
    expect(scenes[0]?.dispose).toHaveBeenCalledTimes(1);
    expect(useSandboxHud.getState()).toMatchObject({ scene: 'idle', travel: null });
    expect(useSessionStore.getState().screen).toBe('lobby');
    arrive();
    await vi.waitFor(() => expect(left).toHaveBeenCalledTimes(1));
    expect(useRoomStore.getState().status).toBe('idle');
    expect(scenes).toHaveLength(1);
  });

  test('나간 뒤 다른 마을에 들어가면 옛 이동과 상관없이 다시 옮겨 다닌다', async () => {
    await enterRoom(friend);
    let arrive = () => undefined as void;
    net.joinVillage.mockImplementationOnce(
      (opts: JoinOptions) =>
        new Promise((resolve) => (arrive = () => resolve(fakeHandle({ ...opts, code: 'LATE22' })))),
    );
    enterHome();
    await vi.waitFor(() => expect(net.joinVillage).toHaveBeenCalledTimes(2));
    await leaveRoom();
    await enterRoom({ ...friend, code: 'DEF567' });
    enterHome();
    await vi.waitFor(() =>
      expect(useRoomStore.getState()).toMatchObject({ mapId: 'myroom', code: 'DEF567' }),
    );
    statusListeners.clear();
    arrive();
    await new Promise((r) => setTimeout(r));
    expect(useRoomStore.getState()).toMatchObject({ mapId: 'myroom', code: 'DEF567' });
  });
});

describe('이전 코드로 다른 사람이 됐을 때', () => {
  const joins = () => net.joinVillage.mock.calls.map(([o]) => o as JoinOptions);
  const friend = { kind: 'friend', map: 'parkseung', code: 'ABC234' } as const;
  const become = (playerId: string) =>
    useProgressStore.setState({ progress: createProgress(playerId, '새사람', 'male', 1) });

  test.each([
    ['마을', friend],
    ['이웃 집', { ...friend, map: 'myroom', home: '0123456789abcdef' }],
  ] as const)('%s에 있었으면 옛 자리를 떠나 같은 곳에 새 사람으로 들어간다', async (_name, req) => {
    await enterRoom(req);
    const left = vi.fn();
    statusListeners.add((status) => status === 'closed' && left());
    become('p-2');
    await vi.waitFor(() => expect(joins()).toHaveLength(2));
    expect(left).toHaveBeenCalledTimes(1);
    expect(joins()[1]).toMatchObject({ ...req, playerId: 'p-2', nickname: '새사람' });
    await vi.waitFor(() => expect(useRoomStore.getState().status).toBe('connected'));
    expect(useSessionStore.getState().screen).toBe('sandbox');
  });

  test('같은 사람의 진행이 바뀐 것으로는 다시 들어가지 않는다', async () => {
    await enterRoom(friend);
    useProgressStore.getState().update((p) => ({ ...p, coin: 5 }));
    expect(joins()).toHaveLength(1);
  });

  test('들어가는 중이거나 맵을 옮기는 중에 바뀌면 옛 사람의 자리는 버리고 새 사람으로 다시 들어간다', async () => {
    const swapDuringJoin = (id: string) =>
      net.joinVillage.mockImplementationOnce((opts: JoinOptions) => {
        become(id);
        return Promise.resolve(fakeHandle(opts));
      });
    swapDuringJoin('p-2');
    await enterRoom(friend);
    expect(joins().map((o) => o.playerId)).toEqual(['p-1', 'p-2']);

    swapDuringJoin('p-3');
    enterHome();
    await vi.waitFor(() => expect(useRoomStore.getState().mapId).toBe('myroom'));
    expect(joins().map((o) => o.playerId)).toEqual(['p-1', 'p-2', 'p-2', 'p-3']);
  });

  test('다른 화면이 위에 떠 있으면 방에서 나간다', async () => {
    await enterRoom(friend);
    useSessionStore.setState({ screen: 'wardrobe' });
    become('p-2');
    await vi.waitFor(() => expect(useRoomStore.getState().status).toBe('idle'));
    expect(joins()).toHaveLength(1);
    expect(useSessionStore.getState().screen).toBe('wardrobe');
  });
});
