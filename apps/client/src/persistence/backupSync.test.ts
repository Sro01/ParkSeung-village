import { mergeBackup } from '@psv/game-core';
import { createProgress, type PlayerProgress } from '@psv/shared';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type * as ProgressStore from '@/store/progress';

type BackupResult =
  { ok: true; data: { ok: true; progress: PlayerProgress } } | { ok: false; error: 'NETWORK' };
const backupProgress = vi.fn<(p: PlayerProgress, keepalive?: boolean) => Promise<BackupResult>>();
vi.mock('@/net/api', () => ({ api: { backupProgress } }));

const progress = (bugeo: number): PlayerProgress => ({
  ...createProgress('id-1', '고양이집사', 'male', 1000),
  bugeo,
});

const saved = (p: PlayerProgress): BackupResult => ({ ok: true, data: { ok: true, progress: p } });
const failed: BackupResult = { ok: false, error: 'NETWORK' };

async function loadModule() {
  vi.resetModules();
  return import('./backupSync');
}

describe('서버 백업 디바운스', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    backupProgress.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  test('5초 안의 여러 변경은 마지막 값으로 요청 1번', async () => {
    backupProgress.mockImplementation((p) => Promise.resolve(saved(p)));
    const { scheduleBackup, BACKUP_DELAY_MS } = await loadModule();
    expect(BACKUP_DELAY_MS).toBe(5000);
    scheduleBackup(progress(1));
    await vi.advanceTimersByTimeAsync(2000);
    scheduleBackup(progress(2));
    scheduleBackup(progress(3));
    expect(backupProgress).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5000);
    expect(backupProgress).toHaveBeenCalledTimes(1);
    expect(backupProgress.mock.calls[0]?.[0].bugeo).toBe(3);
  });

  test('실패해도 예외 없이 넘기고 다음 변경 때 다시 보낸다', async () => {
    backupProgress
      .mockResolvedValueOnce(failed)
      .mockImplementation((p) => Promise.resolve(saved(p)));
    const { scheduleBackup } = await loadModule();
    scheduleBackup(progress(1));
    await vi.advanceTimersByTimeAsync(5000);
    expect(backupProgress).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(backupProgress).toHaveBeenCalledTimes(1);
    scheduleBackup(progress(2));
    await vi.advanceTimersByTimeAsync(5000);
    expect(backupProgress).toHaveBeenCalledTimes(2);
    expect(backupProgress.mock.calls[1]?.[0].bugeo).toBe(2);
  });

  test('보내는 사이 이전 코드로 다른 사람이 되면, 실패해도 옛 사람의 진행을 다시 보내지 않는다', async () => {
    let fail = () => undefined as void;
    backupProgress.mockImplementationOnce(
      () => new Promise((resolve) => (fail = () => resolve(failed))),
    );
    const { scheduleBackup, cancelPendingBackup, installBackupOnHide } = await loadModule();
    const uninstall = installBackupOnHide();
    scheduleBackup(progress(1));
    await vi.advanceTimersByTimeAsync(5000);
    // 진행 저장소의 replace가 부른다
    cancelPendingBackup();
    fail();
    await vi.advanceTimersByTimeAsync(30_000);
    window.dispatchEvent(new Event('pagehide'));
    expect(backupProgress).toHaveBeenCalledTimes(1);
    uninstall();
  });

  test('api가 예외를 던져도 밖으로 새지 않는다', async () => {
    backupProgress.mockRejectedValue(new Error('boom'));
    const { scheduleBackup } = await loadModule();
    scheduleBackup(progress(1));
    await vi.advanceTimersByTimeAsync(5000);
    expect(backupProgress).toHaveBeenCalledTimes(1);
  });

  test('탭이 가려지면 밀린 백업을 기다리지 않고 한 번 보낸다', async () => {
    backupProgress.mockImplementation((p) => Promise.resolve(saved(p)));
    const { scheduleBackup, installBackupOnHide } = await loadModule();
    const uninstall = installBackupOnHide();
    scheduleBackup(progress(1));
    window.dispatchEvent(new Event('pagehide'));
    expect(backupProgress).toHaveBeenCalledExactlyOnceWith(progress(1), true);
    window.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(5000);
    expect(backupProgress).toHaveBeenCalledTimes(1);
    uninstall();
  });

  test('밀린 것이 없으면 가려져도 보내지 않는다', async () => {
    const { installBackupOnHide } = await loadModule();
    const uninstall = installBackupOnHide();
    window.dispatchEvent(new Event('pagehide'));
    expect(backupProgress).not.toHaveBeenCalled();
    uninstall();
  });
});

describe('백업 응답 반영(진행 저장소)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    backupProgress.mockReset();
    localStorage.clear();
  });
  afterEach(() => vi.useRealTimers());

  test('서버에만 있던 모은 것은 받아들이고, 기기가 더 최신인 소모성 값은 기기 것이며 다시 백업하지 않는다', async () => {
    // 다른 기기가 먼저(더 옛 시각에) 올려 둔 진행: 옷 하나·자국 하나·친밀도가 더 있다
    let server: PlayerProgress = {
      ...createProgress('id-1', '고양이집사', 'male', 500),
      bugeo: 99,
      affinityPoints: 200,
      biteMarks: ['neck'],
      ownedItems: ['top_basic', 'bottom_basic', 'hat_straw'],
    };
    backupProgress.mockImplementation((p) => {
      server = mergeBackup(server, p);
      return Promise.resolve(saved(server));
    });
    localStorage.setItem(
      'psv.progress.v1',
      JSON.stringify({ ...createProgress('id-1', '고양이집사', 'male', 1000), bugeo: 2 }),
    );
    vi.resetModules();
    const store = await import('@/store/progress');
    const stop = store.startProgressSync();

    await vi.advanceTimersByTimeAsync(5_000);
    const local = store.useProgressStore.getState().progress;
    expect(local).toMatchObject({ bugeo: 2, affinityPoints: 200, biteMarks: ['neck'] });
    expect(local?.ownedItems).toContain('hat_straw');
    expect(server.bugeo).toBe(2);

    // 서버는 이미 합친 값을 갖고 있으므로 받아들였다고 다시 백업하지 않는다
    await vi.advanceTimersByTimeAsync(60_000);
    expect(backupProgress).toHaveBeenCalledTimes(1);
    stop();
  });

  test('앱 시작 백업의 응답에서 다른 기기가 나중에 저장한 닉네임·북어를 받아 두 기기가 같아진다', async () => {
    // 이전 코드로 합친 뒤 다른 기기(새기기)가 더 나중에 저장했다
    let server: PlayerProgress = {
      ...createProgress('id-1', '새기기', 'female', 5_000),
      bugeo: 20,
      ownedItems: ['top_basic', 'bottom_basic', 'hat_straw'],
    };
    backupProgress.mockImplementation((p) => {
      server = mergeBackup(server, p);
      return Promise.resolve(saved(server));
    });
    localStorage.setItem(
      'psv.progress.v1',
      JSON.stringify({ ...createProgress('id-1', '원래주민', 'male', 1_000), bugeo: 10 }),
    );
    vi.resetModules();
    const store = await import('@/store/progress');
    const stop = store.startProgressSync();
    await vi.advanceTimersByTimeAsync(5_000);

    const local = store.useProgressStore.getState().progress;
    expect(local).toMatchObject({
      nickname: '새기기',
      gender: 'female',
      bugeo: 20,
      updatedAt: 5_000,
    });
    expect(JSON.parse(localStorage.getItem('psv.progress.v1') ?? '{}')).toMatchObject({
      nickname: '새기기',
      bugeo: 20,
    });
    expect(server).toMatchObject({ nickname: '새기기', bugeo: 20 });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(backupProgress).toHaveBeenCalledTimes(1);
    stop();
  });

  test('오프라인으로 쌓인 변경은 서버의 옛 값이 덮지 않고, 연결되면 그 값이 올라간다', async () => {
    let server: PlayerProgress = {
      ...createProgress('id-1', '고양이집사', 'male', 1_000),
      bugeo: 3,
    };
    let online = false;
    backupProgress.mockImplementation((p) => {
      if (!online) return Promise.resolve(failed);
      server = mergeBackup(server, p);
      return Promise.resolve(saved(server));
    });
    localStorage.setItem(
      'psv.progress.v1',
      JSON.stringify({ ...createProgress('id-1', '고양이집사', 'male', 1_000), bugeo: 3 }),
    );
    vi.resetModules();
    const store = await import('@/store/progress');
    const stop = store.startProgressSync();
    await vi.advanceTimersByTimeAsync(5_000);
    store.useProgressStore.getState().update((p) => ({ ...p, bugeo: 10, nickname: '바꾼이름' }));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(backupProgress).toHaveBeenCalledTimes(2);

    online = true;
    store.useProgressStore.getState().update((p) => ({ ...p, churu: 1 }));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(store.useProgressStore.getState().progress).toMatchObject({
      nickname: '바꾼이름',
      bugeo: 10,
      churu: 1,
    });
    expect(server).toMatchObject({ nickname: '바꾼이름', bugeo: 10, churu: 1 });
    stop();
  });

  test('백업 응답을 기다리는 동안 기기에서 또 바꾸면 그 변경을 지키고 다음 백업으로 올린다', async () => {
    // 다른 기기가 내가 보낼 것보다 나중(2,000)에 저장해 두었다
    let server: PlayerProgress = {
      ...createProgress('id-1', '새기기', 'male', 2_000),
      bugeo: 20,
    };
    let store: typeof ProgressStore | null = null;
    let changedMidway = false;
    backupProgress.mockImplementation((p) => {
      server = mergeBackup(server, p);
      if (!changedMidway) {
        changedMidway = true;
        store?.useProgressStore.getState().update((q) => ({ ...q, bugeo: 1 }));
      }
      return Promise.resolve(saved(server));
    });
    localStorage.setItem(
      'psv.progress.v1',
      JSON.stringify({ ...createProgress('id-1', '원래주민', 'male', 1_000), bugeo: 10 }),
    );
    vi.resetModules();
    store = await import('@/store/progress');
    const stop = store.startProgressSync();
    await vi.advanceTimersByTimeAsync(5_000);
    // 응답(새기기·20)보다 내 변경(bugeo 1, 지금 시각)이 새로우므로 기기 것을 둔다
    expect(store.useProgressStore.getState().progress).toMatchObject({
      nickname: '원래주민',
      bugeo: 1,
    });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(backupProgress).toHaveBeenCalledTimes(2);
    expect(server).toMatchObject({ nickname: '원래주민', bugeo: 1 });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(backupProgress).toHaveBeenCalledTimes(2);
    stop();
  });

  test('새로 받을 것이 없으면 진행을 바꾸지 않고 다시 백업하지 않는다', async () => {
    backupProgress.mockImplementation((p) => Promise.resolve(saved(p)));
    localStorage.setItem(
      'psv.progress.v1',
      JSON.stringify(createProgress('id-1', '고양이집사', 'male', 1000)),
    );
    vi.resetModules();
    const store = await import('@/store/progress');
    const before = store.useProgressStore.getState().progress;
    const stop = store.startProgressSync();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(backupProgress).toHaveBeenCalledTimes(1);
    expect(store.useProgressStore.getState().progress).toBe(before);
    stop();
  });

  describe('다른 기기에서 꾸민 집을 옛 화면이 덮지 않는다', () => {
    const decorated: PlayerProgress['homeLayout'] = [{ id: 'furn_plant', x: 2, z: 2, rot: 0 }];
    let server: PlayerProgress;
    const show = (state: 'hidden' | 'visible') => {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
      document.dispatchEvent(new Event('visibilitychange'));
    };
    const open = async () => {
      const old = createProgress('id-1', '고양이집사', 'male', 1_000);
      server = { ...old, coin: 50, homeLayout: decorated, homeUpdatedAt: 2_000, updatedAt: 2_000 };
      backupProgress.mockImplementation((p) => {
        server = mergeBackup(server, p);
        return Promise.resolve(saved(server));
      });
      localStorage.setItem('psv.progress.v1', JSON.stringify(old));
      vi.resetModules();
      const store = await import('@/store/progress');
      return { store, stop: store.startProgressSync() };
    };
    afterEach(() => vi.restoreAllMocks());

    test('켜자마자 화면을 가렸다가 돌아와 진행이 바뀌어도 집과 씅코인을 받아 둔다', async () => {
      const { store, stop } = await open();
      show('hidden');
      await vi.advanceTimersByTimeAsync(100);
      show('visible');
      await vi.advanceTimersByTimeAsync(4_000);
      store.useProgressStore.getState().update((p) => ({ ...p, churu: 1 }));
      await vi.advanceTimersByTimeAsync(10_000);
      expect(server).toMatchObject({ homeLayout: decorated, coin: 50, churu: 1 });
      expect(store.useProgressStore.getState().progress?.homeLayout).toEqual(decorated);
      stop();
    });

    test('켠 뒤 화면을 가려도 최신 진행을 받은 다음에야 시작할 수 있다', async () => {
      const { store, stop } = await open();
      show('hidden');
      expect(store.useProgressStore.getState().ready).toBe(false);
      await vi.advanceTimersByTimeAsync(0);
      expect(store.useProgressStore.getState()).toMatchObject({
        ready: true,
        progress: { homeLayout: decorated, coin: 50 },
      });
      stop();
    });

    test('서버에 못 닿으면 이 기기의 진행으로 시작한다', async () => {
      const { store, stop } = await open();
      stop();
      backupProgress.mockResolvedValue(failed);
      vi.resetModules();
      const offline = await import('@/store/progress');
      const stopOffline = offline.startProgressSync();
      await vi.advanceTimersByTimeAsync(0);
      expect(offline.useProgressStore.getState()).toMatchObject({
        ready: true,
        progress: { coin: store.useProgressStore.getState().progress?.coin },
      });
      stopOffline();
    });

    test('첫 동기화 응답 전에 진행이 바뀌어도 집은 남는다', async () => {
      const { store, stop } = await open();
      store.useProgressStore.getState().update((p) => ({ ...p, churu: 1 }));
      await vi.advanceTimersByTimeAsync(10_000);
      expect(server.homeLayout).toEqual(decorated);
      expect(store.useProgressStore.getState().progress?.homeLayout).toEqual(decorated);
      stop();
    });

    test('켜 둔 화면으로 돌아오면 그사이 다른 기기에서 꾸민 집을 받는다', async () => {
      const { store, stop } = await open();
      await vi.advanceTimersByTimeAsync(5_000);
      show('hidden');
      const moved: PlayerProgress['homeLayout'] = [{ id: 'furn_plant', x: 5, z: 3, rot: 1 }];
      server = { ...server, homeLayout: moved, homeUpdatedAt: 9_000, updatedAt: 9_000 };
      show('visible');
      await vi.advanceTimersByTimeAsync(100);
      expect(store.useProgressStore.getState().progress?.homeLayout).toEqual(moved);
      stop();
    });

    test('이 기기에서 집을 바꾸면 그 배치가 올라간다', async () => {
      const { store, stop } = await open();
      await vi.advanceTimersByTimeAsync(5_000);
      store.useProgressStore.getState().update((p) => ({ ...p, homeLayout: [] }));
      await vi.advanceTimersByTimeAsync(5_000);
      expect(server.homeLayout).toEqual([]);
      stop();
    });
  });
});
