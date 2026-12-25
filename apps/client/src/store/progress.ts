import { absorbServerProgress } from '@psv/game-core';
import { createProgress, type Gender, type PlayerProgress } from '@psv/shared';
import { create } from 'zustand';
import { api, type ApiResult } from '@/net/api';
import {
  backupNow,
  cancelPendingBackup,
  installBackupOnHide,
  onBackupSaved,
  scheduleBackup,
} from '@/persistence/backupSync';
import { loadProgress, saveProgress } from '@/persistence/localProgress';

interface ProgressState {
  progress: PlayerProgress | null;
  /** 켠 뒤 첫 동기화가 끝났다(서버에 못 닿았으면 이 기기 것으로 한다). 그 전에 놀면 옛 값이 다른 기기의 저장을 덮는다 */
  ready: boolean;
  /** 진행을 바꾼다. updatedAt은 지금 시각으로 찍힌다. 진행이 아직 없으면 아무것도 안 한다 */
  update(fn: (p: PlayerProgress) => PlayerProgress): void;
  /** 서버가 돌려준(병합된) 진행으로 통째로 바꾼다. 서버에 이미 있으므로 백업하지 않는다 */
  replace(p: PlayerProgress): void;
}

const saved = loadProgress();

export const useProgressStore = create<ProgressState>()((set, get) => ({
  progress: saved,
  ready: saved === null,
  update(fn) {
    const current = get().progress;
    if (!current) return;
    const changed = fn(current);
    if (changed === current) return;
    const updatedAt = Math.max(Date.now(), current.updatedAt + 1);
    const redecorated =
      changed.homeLayout !== current.homeLayout || changed.homeStyle !== current.homeStyle;
    const next = { ...changed, updatedAt, ...(redecorated && { homeUpdatedAt: updatedAt }) };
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
 * 앱 시작 때 한 번 부른다. 켤 때와 화면으로 돌아올 때 바로 백업해 그 응답으로 다른 기기의 저장을 받고, 탭이 가려질 때 밀린 백업을 보낸다.
 * 백업 응답은 absorbServerProgress로 반영한다: 모은 것은 합집합, 닉네임·북어 등은 다른 기기가 더 나중에 저장했을 때만.
 */
export function startProgressSync(): () => void {
  const stopSaved = onBackupSaved((server) => {
    const local = useProgressStore.getState().progress;
    if (!local) return;
    const next = absorbServerProgress(local, server);
    if (next === local) return;
    // 서버가 이미 가진 값이라 updatedAt을 새로 찍지도, 다시 백업하지도 않는다.
    // 응답을 기다리는 동안 기기에서 또 바꾼 것은 그때 잡힌 백업으로 따로 올라간다.
    saveProgress(next);
    useProgressStore.setState({ progress: next });
  });
  const stopHide = installBackupOnHide();
  const sync = async () => {
    const p = useProgressStore.getState().progress;
    if (p) await backupNow(p);
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible') void sync();
  };
  void sync().then(() => useProgressStore.setState({ ready: true }));
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    stopSaved();
    stopHide();
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
