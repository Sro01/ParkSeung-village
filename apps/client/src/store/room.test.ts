import { createProgress, DEFAULT_OUTFIT, type JoinOptions } from '@psv/shared';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { RoomHandle } from '@/net/room';
import { useProgressStore } from './progress';
import { enterRoom, leaveRoom } from './room';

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

function fakeHandle(opts: JoinOptions): RoomHandle {
  const statusListeners = new Set<Parameters<RoomHandle['onStatus']>[0]>();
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
    on: () => () => undefined,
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

    useProgressStore.getState().update((p) => ({ ...p, gender: 'male' }));
    expect(net.sent).toEqual([['profile', { outfit: DEFAULT_OUTFIT, level: 1, gender: 'male' }]]);

    await leaveRoom();
    await enterRoom({ kind: 'public', map: 'parkseung' });
    expect((net.joinVillage.mock.calls[1]?.[0] as JoinOptions).gender).toBe('male');
  });

  test('옷이 바뀌면 지금 성별과 함께 보내고, 상관없는 변화(북어 개수 그대로 0 이상)는 보내지 않는다', async () => {
    await enterRoom({ kind: 'public', map: 'parkseung' });
    useProgressStore.getState().update((p) => ({ ...p, churu: p.churu + 1 }));
    expect(net.sent).toEqual([]);
    const outfit = { ...DEFAULT_OUTFIT, top: 'top_short_white' };
    useProgressStore.getState().update((p) => ({ ...p, outfit }));
    expect(net.sent).toEqual([['profile', { outfit, level: 1, gender: 'female' }]]);
  });
});
