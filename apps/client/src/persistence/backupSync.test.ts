import { createProgress, type PlayerProgress } from '@psv/shared';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const backupProgress = vi.fn<(p: PlayerProgress) => Promise<{ ok: boolean }>>();
const sendBackupKeepalive = vi.fn<(p: PlayerProgress) => void>();
vi.mock('@/net/api', () => ({ api: { backupProgress, sendBackupKeepalive } }));

const progress = (bugeo: number): PlayerProgress => ({
  ...createProgress('id-1', '고양이집사', 'male', 1000),
  bugeo,
});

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
    backupProgress.mockResolvedValue({ ok: true });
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
    backupProgress.mockResolvedValueOnce({ ok: false }).mockResolvedValue({ ok: true });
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
    backupProgress.mockResolvedValue({ ok: false });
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
