import { mergeBackup } from '@psv/game-core';
import { createProgress, type PlayerProgress } from '@psv/shared';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

type BackupResult =
  { ok: true; data: { ok: true; progress: PlayerProgress } } | { ok: false; error: 'NETWORK' };
const backupProgress = vi.fn<(p: PlayerProgress) => Promise<BackupResult>>();
const sendBackupKeepalive = vi.fn<(p: PlayerProgress) => void>();
vi.mock('@/net/api', () => ({ api: { backupProgress, sendBackupKeepalive } }));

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
    sendBackupKeepalive.mockReset();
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

  test('api가 예외를 던져도 밖으로 새지 않는다', async () => {
    backupProgress.mockRejectedValue(new Error('boom'));
    const { scheduleBackup } = await loadModule();
    scheduleBackup(progress(1));
    await vi.advanceTimersByTimeAsync(5000);
    expect(backupProgress).toHaveBeenCalledTimes(1);
  });

  test('탭이 가려지면 밀린 백업을 한 번 보낸다', async () => {
    backupProgress.mockResolvedValue(failed);
    const { scheduleBackup, installBackupOnHide } = await loadModule();
    const uninstall = installBackupOnHide();
    scheduleBackup(progress(1));
    window.dispatchEvent(new Event('pagehide'));
    expect(sendBackupKeepalive).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('pagehide'));
    expect(sendBackupKeepalive).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(backupProgress).not.toHaveBeenCalled();
    uninstall();
  });

  test('밀린 것이 없으면 가려져도 보내지 않는다', async () => {
    const { installBackupOnHide } = await loadModule();
    const uninstall = installBackupOnHide();
    window.dispatchEvent(new Event('pagehide'));
    expect(sendBackupKeepalive).not.toHaveBeenCalled();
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

  test('서버에만 있던 모은 것은 받아들이고 소모성 값은 기기 것, 다시 백업한 뒤 멈춘다', async () => {
    // 다른 기기가 먼저 올려 둔 진행: 옷 하나·자국 하나·친밀도가 더 있다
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

    // 받아들인 변화가 한 번 더 백업되고, 그 응답에는 새것이 없어 거기서 끝난다
    await vi.advanceTimersByTimeAsync(60_000);
    expect(backupProgress).toHaveBeenCalledTimes(2);
    expect(server.bugeo).toBe(2);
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
});
