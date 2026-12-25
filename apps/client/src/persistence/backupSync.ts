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

async function flush(keepalive = false): Promise<void> {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  const p = pending;
  if (!p) return;
  pending = null;
  const before = discards;
  const res = await api.backupProgress(p, keepalive).catch(() => null);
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

/** 기다리지 않고 보내 다른 기기의 저장을 바로 받는다(앱을 켤 때, 화면으로 돌아올 때). 응답을 반영했거나 실패하면 끝난다 */
export function backupNow(p: PlayerProgress): Promise<void> {
  pending = p;
  return flush();
}

export function cancelPendingBackup(): void {
  discards++;
  pending = null;
  if (timer !== null) clearTimeout(timer);
  timer = null;
}

// 가려졌다가 돌아오는 화면도 많다. 응답을 버리면 다른 기기의 저장을 못 받은 채 이어서 놀게 된다
const flushOnHide = () => void flush(true);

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
