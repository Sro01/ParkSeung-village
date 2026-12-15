import { APPEASE_PAT_TAPS, APPEASE_PAT_WINDOW_MS, CHASE_GIVEUP_MS } from '@psv/shared';

export interface ChaseState {
  targetId: string;
  startedAt: number;
}

export type ChaseEvent =
  | { type: 'selfAppease'; taps: number; windowMs: number }
  | { type: 'otherGaveBugeo' }
  | { type: 'tick' };

export type ChaseOutcome = 'continue' | 'released' | 'gaveUp';

export function chaseOutcome(state: ChaseState, nowMs: number, event: ChaseEvent): ChaseOutcome {
  // 해제 조건을 시간 초과보다 먼저 본다: 60초 직후에 들어온 해제도 주민에게 유리하게 released.
  if (event.type === 'otherGaveBugeo') return 'released';
  if (
    event.type === 'selfAppease' &&
    event.taps >= APPEASE_PAT_TAPS &&
    event.windowMs <= APPEASE_PAT_WINDOW_MS
  ) {
    return 'released';
  }
  return nowMs - state.startedAt >= CHASE_GIVEUP_MS ? 'gaveUp' : 'continue';
}
