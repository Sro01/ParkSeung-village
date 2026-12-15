import { absorbServerProgress } from '@psv/game-core';
import { createProgress, type Gender, type PlayerProgress } from '@psv/shared';
import { create } from 'zustand';
import { api, type ApiResult } from '@/net/api';
import {
  cancelPendingBackup,
  installBackupOnHide,
  onBackupSaved,
  scheduleBackup,
} from '@/persistence/backupSync';
import { loadProgress, saveProgress } from '@/persistence/localProgress';

interface ProgressState {
  progress: PlayerProgress | null;
  /** 진행을 바꾼다. updatedAt은 지금 시각으로 찍힌다. 진행이 아직 없으면 아무것도 안 한다 */
  update(fn: (p: PlayerProgress) => PlayerProgress): void;
  /** 서버가 돌려준(병합된) 진행으로 통째로 바꾼다. 서버에 이미 있으므로 백업하지 않는다 */
  replace(p: PlayerProgress): void;
}

export const useProgressStore = create<ProgressState>()((set, get) => ({
  progress: loadProgress(),
  update(fn) {
    const current = get().progress;
    if (!current) return;
    const changed = fn(current);
    if (changed === current) return;
    const next = { ...changed, updatedAt: Math.max(Date.now(), current.updatedAt + 1) };
    saveProgress(next);
    set({ progress: next });
    scheduleBackup(next);
  },
  replace(p) {
    // 바뀌기 전 플레이어 ID로 밀려 있던 백업이 뒤늦게 나가지 않게 버린다
    cancelPendingBackup();
    saveProgress(p);
    set({ progress: p });
  },
}));

// http로 연 개발 서버(폰에서 내부 IP 접속)는 보안 컨텍스트가 아니라 randomUUID가 없다
function newPlayerId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function startNewProgress(nickname: string, gender: Gender): PlayerProgress {
  const p = createProgress(newPlayerId(), nickname.trim(), gender, Date.now());
  saveProgress(p);
  useProgressStore.setState({ progress: p });
  scheduleBackup(p);
  return p;
}

export async function issueTransferCode(): Promise<ApiResult<string>> {
  const p = useProgressStore.getState().progress;
  if (!p) return { ok: false, error: 'BAD_REQUEST' };
  // 서버에 진행이 아직 없으면 코드를 줄 수 없으니 먼저 백업을 끝낸다
  const backup = await api.backupProgress(p);
  if (!backup.ok) return backup;
  const res = await api.issueTransferCode(p.playerId);
  return res.ok ? { ok: true, data: res.data.code } : res;
}

export async function applyTransferCode(code: string): Promise<ApiResult<PlayerProgress>> {
  const local = useProgressStore.getState().progress ?? undefined;
  const res = await api.transfer(code, local);
  if (res.ok) useProgressStore.getState().replace(res.data);
  return res;
}

/**
 * 앱 시작 때 한 번: 지난번에 못 보낸 백업을 다시 보내고, 탭이 가려질 때 밀린 백업을 보낸다.
 * 백업 응답에 다른 기기에서 모은 것(옷·자국·친밀도 등)이 있으면 그것만 받아들인다(소모성 값은 기기 것).
 */
export function startProgressSync(): () => void {
  const p = useProgressStore.getState().progress;
  if (p) scheduleBackup(p);
  // 받아들일 것이 없으면 absorbServerProgress가 같은 객체를 돌려줘 update가 다시 백업하지 않는다
  const stopSaved = onBackupSaved((server) =>
    useProgressStore.getState().update((local) => absorbServerProgress(local, server)),
  );
  const stopHide = installBackupOnHide();
  return () => {
    stopSaved();
    stopHide();
  };
}
