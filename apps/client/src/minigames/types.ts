import type { MinigameId } from '@psv/shared';
import type { ActionStream } from '@/input/actions';
import type { Engine } from '@/render/engine';

/**
 * 미니게임 플러그인. 실행기(`runner.ts`)가 빈 씬·카메라를 무대에 띄운 뒤
 * load → start → 매 프레임 update → finished면 result → dispose 순서로 부른다.
 * 도중에 나가면 finished를 기다리지 않고 바로 dispose한다(기록 없음).
 */
export interface Minigame {
  id: MinigameId;
  /** engine.scene(실행기가 띄운 빈 씬)에 자기 물체를 넣고 engine.camera를 맞춘다 */
  load(engine: Engine): Promise<void>;
  /** nowMs는 performance.now() 기준 */
  start(input: ActionStream, nowMs: number): void;
  /** dtMs는 0~100(엔진이 자른다) */
  update(dtMs: number): void;
  readonly finished: boolean;
  result(): { score: number; durationMs: number };
  /** 넣은 물체를 모두 해제해 engine.scene 자식 수를 load 전으로 되돌리고 입력 구독을 푼다. 두 번 불러도 안전해야 한다 */
  dispose(): void;
}
