import { playerProgressSchema, type PlayerProgress } from '@psv/shared';

export { playerProgressSchema };

export const PROGRESS_KEY = 'psv.progress.v1';

export function loadProgress(): PlayerProgress | null {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (raw === null) return null;
    const parsed = playerProgressSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function saveProgress(p: PlayerProgress): void {
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(p));
  } catch {
    // 저장소가 막힌 브라우저(사생활 보호 모드 등)에서는 서버 백업만 남는다
  }
}
