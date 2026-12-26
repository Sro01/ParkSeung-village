/** 제자리에서 뛰어오르는 높이(m) */
export const JUMP_HEIGHT = 1;
const RISE_MS = 330;
// 올라갈 때보다 조금 빨리 떨어진다
const FALL_MS = 270;
/** 발이 떠서 다시 닿을 때까지 */
export const JUMP_MS = RISE_MS + FALL_MS;
/** 닿기 전 이만큼 안에 누르면 닿자마자 다시 뛴다 */
export const JUMP_BUFFER_MS = 150;

/** 뛴 지 ms 뒤 땅에서 뜬 높이(m) */
export function jumpHeight(ms: number): number {
  if (ms <= 0 || ms >= JUMP_MS) return 0;
  const fromTop = ms < RISE_MS ? (RISE_MS - ms) / RISE_MS : (ms - RISE_MS) / FALL_MS;
  return JUMP_HEIGHT * (1 - fromTop * fromTop);
}

// 뛰었다는 소식이 늦게 닿은 만큼 봐 주는 시간. 내 화면에서 넘은 눈덩이에 맞지 않게 한다
const JUMP_GRACE_MS = 100;

/**
 * 서버가 눈덩이를 피했는지 볼 때의 높이. 오르는 동안만 조금 앞선 때로 본다.
 * 쉬지 않고 이어 뛴 것(hopping)은 때를 골라 피한 것이 아니라 봐 주지 않는다: 계속 뛰기만 해도 안 맞게 된다
 */
export function judgedJumpHeight(ms: number, hopping: boolean): number {
  if (hopping || ms < 0 || ms >= RISE_MS) return jumpHeight(ms);
  return jumpHeight(Math.min(RISE_MS, ms + JUMP_GRACE_MS));
}

export interface Jump {
  /** 뛴 뒤 지난 시간. 땅에 있으면 null */
  ms: number | null;
  /** 닿자마자 다시 뛴다 */
  again: boolean;
}

export const createJump = (): Jump => ({ ms: null, again: false });

/** 점프를 누른다. 지금 뛰어오르면 true. 공중에서는 다시 뛰지 않고, 닿기 직전이면 기억해 둔다 */
export function pressJump(jump: Jump): boolean {
  if (jump.ms === null) {
    jump.ms = 0;
    return true;
  }
  if (jump.ms >= JUMP_MS - JUMP_BUFFER_MS) jump.again = true;
  return false;
}

/**
 * dtMs만큼 보낸다. 이번에 땅에 닿았으면 'landed', 닿자마자 다시 뛰었으면 'again'.
 * 닿은 뒤 남은 시간을 다음 점프에 넘겨 프레임 시간이 달라도 높이가 같다
 */
export function stepJump(jump: Jump, dtMs: number, mayRepeat: boolean): 'landed' | 'again' | null {
  if (jump.ms === null) return null;
  jump.ms += Math.max(0, dtMs);
  if (jump.ms < JUMP_MS) return null;
  const again = jump.again && mayRepeat;
  jump.ms = again ? jump.ms - JUMP_MS : null;
  jump.again = false;
  return again ? 'again' : 'landed';
}
