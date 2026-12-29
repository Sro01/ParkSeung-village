import type { Vec2 } from '@psv/shared';

export const LEFT_KEYS: readonly string[] = ['KeyA', 'ArrowLeft'];
export const RIGHT_KEYS: readonly string[] = ['KeyD', 'ArrowRight'];
export const UP_KEYS: readonly string[] = ['KeyW', 'ArrowUp'];
export const DOWN_KEYS: readonly string[] = ['KeyS', 'ArrowDown'];

export const MOVE_KEYS: ReadonlySet<string> = new Set([
  ...LEFT_KEYS,
  ...RIGHT_KEYS,
  ...UP_KEYS,
  ...DOWN_KEYS,
]);
/** 마을에서 행동하는 키 */
export const USE_KEY = 'KeyE';
/** 마을에서는 점프. 미니게임에서는 E와 같은 행동 키다 */
export const JUMP_KEY = 'Space';
export const ACT_KEYS: ReadonlySet<string> = new Set([USE_KEY, JUMP_KEY]);
export const RUN_KEYS: ReadonlySet<string> = new Set(['ShiftLeft', 'ShiftRight']);
export const MINIMAP_KEY = 'KeyM';
export const THROW_KEY = 'KeyF';
export const ROLL_KEY = 'KeyR';
export const VIEW_KEY = 'KeyV';
/** "분신 씅질이"의 그루밍·식빵. 냥펀치는 점프 키, 먹기는 행동 키를 쓴다 */
export const GROOM_KEY = 'KeyG';
export const LOAF_KEY = 'KeyB';

const any = (pressed: ReadonlySet<string>, codes: readonly string[]) =>
  codes.some((c) => pressed.has(c));

/** 눌린 키(KeyboardEvent.code) → move. 반대 키는 상쇄, 대각선은 길이 1. */
export function keysToMove(pressed: ReadonlySet<string>): Vec2 {
  const x = Number(any(pressed, RIGHT_KEYS)) - Number(any(pressed, LEFT_KEYS));
  const z = Number(any(pressed, DOWN_KEYS)) - Number(any(pressed, UP_KEYS));
  const len = Math.hypot(x, z);
  return len === 0 ? { x: 0, z: 0 } : { x: x / len, z: z / len };
}

/** 채팅 입력처럼 글자를 치는 곳의 키는 게임 입력으로 쓰지 않는다. */
export function isTypingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT')
  );
}
