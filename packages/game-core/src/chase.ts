import {
  APPEASE_PAT_TAPS,
  APPEASE_PAT_WINDOW_MS,
  CHASE_GIVEUP_MS,
  CHASE_SPEED_FACTOR,
  ICE_SPEED_FACTOR,
  PLAYER_WALK_SPEED,
  ROLL_SPEED_FACTOR,
} from '@psv/shared';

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

/** 주민이 낼 수 있는 속도(m/s). 쫓기거나 눈덩이를 굴리면 느려지고 빙판에서는 빨라진다 */
export function walkSpeed(chased: boolean, rolling: boolean, ice = false): number {
  return (
    PLAYER_WALK_SPEED *
    (chased ? CHASE_SPEED_FACTOR : 1) *
    (rolling ? ROLL_SPEED_FACTOR : 1) *
    (ice ? ICE_SPEED_FACTOR : 1)
  );
}
