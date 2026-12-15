import { create } from 'zustand';

export const PREFS_KEY = 'psv.prefs.v1';

interface PrefsState {
  showBiteMarks: boolean;
  setShowBiteMarks(v: boolean): void;
}

function loadShowBiteMarks(): boolean {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw === null) return true;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null && 'showBiteMarks' in parsed) {
      const v = (parsed as { showBiteMarks: unknown }).showBiteMarks;
      if (typeof v === 'boolean') return v;
    }
  } catch {
    // 손상된 값은 기본값으로 돌아간다
  }
  return true;
}

export const usePrefsStore = create<PrefsState>()((set) => ({
  showBiteMarks: loadShowBiteMarks(),
  setShowBiteMarks(v) {
    set({ showBiteMarks: v });
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ showBiteMarks: v }));
    } catch {
      // 저장소가 막힌 브라우저에서는 이번 접속 동안만 유지된다
    }
  },
}));
