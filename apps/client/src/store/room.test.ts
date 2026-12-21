import { createProgress, DEFAULT_OUTFIT, type JoinOptions } from '@psv/shared';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { RoomHandle } from '@/net/room';
import { useProgressStore } from './progress';
import { enterRoom, leaveRoom, useRoomStore } from './room';

const net = vi.hoisted(() => ({
  joinVillage: vi.fn(),
  sent: [] as [string, unknown][],
}));

vi.mock('@/net/room', () => ({
  joinVillage: net.joinVillage,
  joinFailureOf: () => 'NETWORK',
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
    code: null,
    sessionId: 's-me',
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

  test('붙자마자 지금 단계·옷·성별·북어를 보낸다(재접속한 자리는 서버가 옛 값을 들고 있다)', async () => {
    useProgressStore.getState().update((p) => ({ ...p, affinityPoints: 850, bugeo: 0 }));
    await enterRoom({ kind: 'public', map: 'parkseung' });
    expect(net.sent).toEqual([
      ['holding', { bugeo: false }],
      ['profile', { outfit: DEFAULT_OUTFIT, level: 7, gender: 'female' }],
    ]);
  });

  test('끊겼다가 다시 붙으면 그사이 바뀐 단계를 다시 보낸다', async () => {
    await enterRoom({ kind: 'public', map: 'parkseung' });
    for (const cb of [...statusListeners]) cb('reconnecting');
    useProgressStore.getState().update((p) => ({ ...p, affinityPoints: 850 }));
    net.sent = [];
    for (const cb of [...statusListeners]) cb('connected');
    expect(net.sent).toEqual([
      ['holding', { bugeo: true }],
      ['profile', { outfit: DEFAULT_OUTFIT, level: 7, gender: 'female' }],
    ]);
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
