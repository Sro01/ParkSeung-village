import type { PlayerProgress } from '@psv/shared';
import { api } from '@/net/api';

export const BACKUP_DELAY_MS = 5000;

let pending: PlayerProgress | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
// 버릴 때마다 는다. 보내던 백업이 그사이 버려진 것인지 안다
let discards = 0;
let onSaved: ((server: PlayerProgress) => void) | null = null;

/** 백업이 성공하면 서버가 저장된 것과 병합해 돌려준 진행을 받는다(진행 저장소가 등록) */
export function onBackupSaved(fn: (server: PlayerProgress) => void): () => void {
  onSaved = fn;
  return () => {
    if (onSaved === fn) onSaved = null;
  };
}

async function flush(): Promise<void> {
  timer = null;
  const p = pending;
  if (!p) return;
  pending = null;
  const before = discards;
  const res = await api.backupProgress(p).catch(() => null);
  if (res?.ok) {
    onSaved?.(res.data.progress);
    return;
  }
  // 실패한 값은 새 타이머 없이 쥐고만 있다가 다음 변경이나 탭 가림 때 함께 보낸다.
  // 보내는 사이 버렸으면(이전 코드로 다른 사람이 됐다) 옛 사람의 진행이라 되돌리지 않는다
  if (pending === null && discards === before) pending = p;
}

// 첫 변경부터 5초 뒤에 그 사이 마지막 진행 하나만 보낸다(계속 바뀌어도 5초마다 한 번은 나간다)
export function scheduleBackup(p: PlayerProgress): void {
  pending = p;
  timer ??= setTimeout(() => void flush(), BACKUP_DELAY_MS);
}

export function cancelPendingBackup(): void {
  discards++;
  pending = null;
  if (timer !== null) clearTimeout(timer);
  timer = null;
}

function flushOnHide(): void {
  const p = pending;
  if (!p) return;
  cancelPendingBackup();
  api.sendBackupKeepalive(p);
}

export function installBackupOnHide(): () => void {
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') flushOnHide();
  };
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', flushOnHide);
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', flushOnHide);
  };
}
