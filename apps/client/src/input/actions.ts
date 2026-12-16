import type { Vec2 } from '@psv/shared';
import { dragToCameraDelta } from './cameraDrag';
import { createJoystickView, joystickVector } from './joystick';
import { ACT_KEYS, MINIMAP_KEY, MOVE_KEYS, isTypingTarget, keysToMove } from './keyboard';

export type ActionEvent = 'act' | 'minimap';

export interface ActionStream {
  /** 이동 입력. x 오른쪽 +, z 화면 아래(뒤) +, 길이 ≤ 1. 카메라 기준이므로 cameraRelativeMove로 월드 방향을 얻는다. */
  readonly move: Vec2;
  /** 지난번 읽은 뒤 쌓인 카메라 회전(라디안). 읽으면 비워지므로 프레임에 한 곳에서 한 번만 읽는다. */
  readonly cameraDelta: { yaw: number; pitch: number };
  /** 행동 키(E/Space)를 누르고 있는 동안 true */
  readonly act: boolean;
  /** 한 번 눌림 이벤트 구독. 반환값은 해제. */
  on(event: ActionEvent, cb: () => void): () => void;
  /** HUD 버튼이 키보드와 같은 이벤트를 내게 한다. */
  trigger(event: ActionEvent): void;
  dispose(): void;
}

/** 이 속성이 있는 요소(와 그 안)에서 시작한 터치·클릭은 조이스틱·카메라가 가로채지 않는다. */
export const UI_ATTR = 'data-ui';

// 이 요소들 위에서 시작한 포인터는 표시가 없어도 그 요소의 것이다(클릭이 버튼에 닿아야 한다)
const INTERACTIVE = `[${UI_ATTR}], button, a[href], input, textarea, select, label, summary, [role="button"], [role="tab"], [role="link"], [role="slider"], [contenteditable=""], [contenteditable="true"], [tabindex]:not([tabindex="-1"])`;

interface Drag {
  id: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
}

/**
 * target 위의 터치·마우스와 창의 키보드를 하나의 입력으로 모은다. target은 화면 전체를 덮는 요소.
 * 조이스틱·카메라 드래그는 3D 뷰 표면(surface, 앱에서는 캔버스) 위에서 시작한 포인터만 잡는다:
 * 표면이 숨어 있거나(3D 화면이 아님) 다른 화면·대화형 요소가 덮은 곳에서 시작한 포인터는 그 요소의 것이다.
 * 키보드도 표면이 숨어 있으면 가로채지 않는다.
 */
export function createActionStream(target: HTMLElement, surface: Element = target): ActionStream {
  const keys = new Set<string>();
  const actKeys = new Set<string>();
  const listeners: Record<ActionEvent, Set<() => void>> = { act: new Set(), minimap: new Set() };
  const view = createJoystickView(target);
  let joystick: Drag | null = null;
  let joyMove: Vec2 = { x: 0, z: 0 };
  let look: Drag | null = null;
  let yaw = 0;
  let pitch = 0;

  const emit = (event: ActionEvent) => {
    for (const cb of [...listeners[event]]) cb();
  };

  const endJoystick = () => {
    joystick = null;
    joyMove = { x: 0, z: 0 };
    view.hide();
  };

  const surfaceShown = () => getComputedStyle(surface).visibility !== 'hidden';

  const startsGesture = (el: EventTarget | null) =>
    el instanceof Element && surface.contains(el) && !el.closest(INTERACTIVE) && surfaceShown();

  const onPointerDown = (e: PointerEvent) => {
    if (!startsGesture(e.target)) return;
    const drag: Drag = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
    };
    const rect = target.getBoundingClientRect();
    const leftHalf = e.clientX < rect.left + rect.width / 2;
    if (e.pointerType !== 'mouse' && leftHalf) {
      if (joystick) return;
      joystick = drag;
      view.show(e.clientX, e.clientY);
    } else {
      if (look) return;
      look = drag;
    }
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      // 합성 이벤트나 이미 끝난 포인터는 잡을 수 없지만 창 리스너로 계속 받는다
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    if (joystick?.id === e.pointerId) {
      const dx = e.clientX - joystick.startX;
      const dy = e.clientY - joystick.startY;
      joyMove = joystickVector(dx, dy);
      view.moveKnob(dx, dy);
    } else if (look?.id === e.pointerId) {
      const d = dragToCameraDelta(
        e.clientX - look.lastX,
        e.clientY - look.lastY,
        target.getBoundingClientRect().height,
      );
      yaw += d.yaw;
      pitch += d.pitch;
      look.lastX = e.clientX;
      look.lastY = e.clientY;
    }
  };

  const onPointerEnd = (e: PointerEvent) => {
    if (joystick?.id === e.pointerId) endJoystick();
    if (look?.id === e.pointerId) look = null;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (isTypingTarget(e.target) || !surfaceShown()) return;
    const code = e.code;
    if (MOVE_KEYS.has(code) || ACT_KEYS.has(code)) e.preventDefault();
    if (MOVE_KEYS.has(code)) keys.add(code);
    if (e.repeat) return;
    if (ACT_KEYS.has(code)) {
      actKeys.add(code);
      emit('act');
    } else if (code === MINIMAP_KEY) {
      emit('minimap');
    }
  };

  const onKeyUp = (e: KeyboardEvent) => {
    keys.delete(e.code);
    actKeys.delete(e.code);
  };

  const releaseAll = () => {
    keys.clear();
    actKeys.clear();
    endJoystick();
    look = null;
  };
  const onVisibility = () => {
    if (document.hidden) releaseAll();
  };

  target.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerEnd);
  window.addEventListener('pointercancel', onPointerEnd);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', onVisibility);

  return {
    get move() {
      const k = keysToMove(keys);
      const x = k.x + joyMove.x;
      const z = k.z + joyMove.z;
      const len = Math.hypot(x, z);
      return len > 1 ? { x: x / len, z: z / len } : { x, z };
    },
    get cameraDelta() {
      const d = { yaw, pitch };
      yaw = 0;
      pitch = 0;
      return d;
    },
    get act() {
      return actKeys.size > 0;
    },
    on(event, cb) {
      listeners[event].add(cb);
      return () => {
        listeners[event].delete(cb);
      };
    },
    trigger: emit,
    dispose() {
      releaseAll();
      target.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseAll);
      document.removeEventListener('visibilitychange', onVisibility);
      listeners.act.clear();
      listeners.minimap.clear();
      view.dispose();
    },
  };
}
