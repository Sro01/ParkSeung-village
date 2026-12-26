import { createJump, JUMP_HEIGHT, jumpHeight, pressJump, stepJump } from '@psv/game-core';

// 닿은 뒤 무릎을 굽혔다 펴는 시간
const CROUCH_MS = 200;
// 이만큼 뜨면 다리를 다 접는다(최고 높이에 대한 비율)
const TUCK_AT = 0.7;

/** 뛰는 주민의 자세(ResidentView.setJump) */
export interface JumpPose {
  readonly airborne: boolean;
  /** 땅에서 뜬 높이(m) */
  readonly height: number;
  /** 다리를 접은 정도 0~1 */
  readonly tuck: number;
  /** 닿고 나서 웅크린 정도 0~1 */
  readonly crouch: number;
}

export interface JumpMotion extends JumpPose {
  /** 내가 눌렀다. 지금 뛰어오르면 true */
  press(): boolean;
  /** 남이 뛰었다. 보간된 위치에 맞춰 delayMs 뒤에 뛴다 */
  launchIn(delayMs: number): void;
  update(dtMs: number, mayRepeat: boolean): 'landed' | 'again' | null;
}

export function createJumpMotion(): JumpMotion {
  const jump = createJump();
  let height = 0;
  let tuck = 0;
  let crouchMs = CROUCH_MS;
  let waitMs: number | null = null;
  return {
    get height() {
      return height;
    },
    get airborne() {
      return jump.ms !== null;
    },
    get tuck() {
      return tuck;
    },
    get crouch() {
      return jump.ms === null && crouchMs < CROUCH_MS
        ? Math.sin((crouchMs / CROUCH_MS) * Math.PI)
        : 0;
    },
    press: () => pressJump(jump),
    launchIn(delayMs) {
      waitMs = delayMs;
    },
    update(dtMs, mayRepeat) {
      crouchMs = Math.min(CROUCH_MS, crouchMs + dtMs);
      const event = stepJump(jump, dtMs, mayRepeat);
      if (event) crouchMs = 0;
      if (waitMs !== null) {
        waitMs -= dtMs;
        // 앞 점프가 아직 안 끝났으면 닿을 때까지 기다렸다 뛴다
        if (waitMs <= 0 && jump.ms === null) {
          pressJump(jump);
          waitMs = null;
        }
      }
      height = jumpHeight(jump.ms ?? 0);
      const k = Math.min(1, height / JUMP_HEIGHT / TUCK_AT);
      tuck = k * k * (3 - 2 * k);
      return event;
    },
  };
}
