import { STATUE_DAILY_BUGEO, type PlayerProgress } from '@psv/shared';
import { dayKey } from './time';

/** 시계를 되돌려 다시 받지 못하게, 저장된 날보다 뒤일 때만 새 날로 본다 */
export function canClaimStatue(p: PlayerProgress, nowMs: number): boolean {
  return dayKey(nowMs) > p.statueDay;
}

/** 씅질이 석상에서 오늘 몫의 북어를 받는다. 이미 받았으면 같은 객체와 gained 0 */
export function claimStatue(
  p: PlayerProgress,
  nowMs: number,
): { progress: PlayerProgress; gained: number } {
  if (!canClaimStatue(p, nowMs)) return { progress: p, gained: 0 };
  return {
    progress: {
      ...p,
      bugeo: p.bugeo + STATUE_DAILY_BUGEO,
      statueDay: dayKey(nowMs),
      updatedAt: nowMs,
    },
    gained: STATUE_DAILY_BUGEO,
  };
}
