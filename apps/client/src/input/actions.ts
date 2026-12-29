import type { Vec2 } from '@psv/shared';
import { TAP_SLOP_PX } from '@/platform/multiTouchTap';
import { dragToCameraDelta } from './cameraDrag';
import { createJoystickView, joystickRuns, joystickVector } from './joystick';
import {
  ACT_KEYS,
  GROOM_KEY,
  JUMP_KEY,
  LOAF_KEY,
  MINIMAP_KEY,
  MOVE_KEYS,
  ROLL_KEY,
  RUN_KEYS,
  THROW_KEY,
  USE_KEY,
  VIEW_KEY,
  isTypingTarget,
  keysToMove,
} from './keyboard';

/** act = 미니게임의 행동 키(E·Space), use·jump = 마을에서 둘로 나뉜 E와 Space */
export type ActionEvent =
  'act' | 'use' | 'jump' | 'minimap' | 'throw' | 'roll' | 'view' | 'groom' | 'loaf';

const KEY_EVENTS: Readonly<Record<string, ActionEvent>> = {
  [USE_KEY]: 'use',
  [JUMP_KEY]: 'jump',
  [MINIMAP_KEY]: 'minimap',
  [THROW_KEY]: 'throw',
  [ROLL_KEY]: 'roll',
  [VIEW_KEY]: 'view',
  [GROOM_KEY]: 'groom',
  [LOAF_KEY]: 'loaf',
};

export interface ActionStream {
  /** 이동 입력. x 오른쪽 +, z 화면 아래(뒤) +, 길이 ≤ 1. 카메라 기준이므로 cameraRelativeMove로 월드 방향을 얻는다. */
  readonly move: Vec2;
  /** 달리려 한다(조이스틱을 테두리 밖 점선까지 밀거나 Shift를 누른 채 이동). allowRun으로 켜 둔 동안만 */
  readonly run: boolean;
  /** 달리기를 받을지(처음에는 받지 않는다). 받는 동안 조이스틱에 달리기 테두리가 보인다. 매 프레임 불러도 된다 */
  allowRun(allowed: boolean): void;
  /** 지난번 읽은 뒤 쌓인 카메라 회전(라디안). 읽으면 비워지므로 프레임에 한 곳에서 한 번만 읽는다. */
  readonly cameraDelta: { yaw: number; pitch: number };
  /** 지난번 읽은 뒤 쌓인 핀치·휠 줌 배율(거리에 곱함, >1 멀어짐). 읽으면 1로 돌아간다. */
  readonly zoom: number;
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
/** 화면 가운데에 떠 있는 버튼의 표시: 짧게 누르면 그 버튼, 끌면 빈 화면에서 시작한 것처럼 조이스틱·카메라가 된다. */
export const DRAG_THROUGH_ATTR = 'data-drag-through';

// 이 요소들 위에서 시작한 포인터는 표시가 없어도 그 요소의 것이다(클릭이 버튼에 닿아야 한다)
const INTERACTIVE = `[${UI_ATTR}], button, a[href], input, textarea, select, label, summary, [role="button"], [role="tab"], [role="link"], [role="slider"], [contenteditable=""], [contenteditable="true"], [tabindex]:not([tabindex="-1"])`;

/** 줌 입력 감도. 개발 모드 조정 창(F9)이 실행 중에 바꾼다 */
export const ZOOM_INPUT_TUNING = {
  /** 마우스 휠 deltaY(px) 1당 줌 배율 지수: 한 칸(약 100px)에 약 10% */
  wheelPerPx: 0.001,
  // 트랙패드 핀치는 브라우저가 ctrl+휠로 보낸다. 크롬은 deltaY = -100·ln(배율)이라 0.01이면 벌린 만큼 줌된다
  trackpadPerPx: 0.01,
  /** 터치 핀치: 손가락 간격 비의 거듭제곱. 1이면 벌린 만큼, 클수록 더 많이 */
  touchPower: 1,
};
// 줄 단위로 오는 휠(파이어폭스)의 한 줄을 px로 본다
const WHEEL_LINE_PX = 16;

interface Drag {
  id: number;
  mouse: boolean;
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
  const runKeys = new Set<string>();
  const listeners: Record<ActionEvent, Set<() => void>> = {
    act: new Set(),
    use: new Set(),
    jump: new Set(),
    minimap: new Set(),
    throw: new Set(),
    roll: new Set(),
    view: new Set(),
    groom: new Set(),
    loaf: new Set(),
  };
  const view = createJoystickView(target);
  let joystick: Drag | null = null;
  let joyMove: Vec2 = { x: 0, z: 0 };
  let joyRun = false;
  let runAllowed = false;
  let look: Drag | null = null;
  // 오른쪽 절반 두 손가락. 핀치 동안 시점 회전은 멈춘다
  let pinch: { a: Drag; b: Drag; span: number } | null = null;
  // 핀치가 끝나고 남은 손가락: 떨어질 때까지 아무것도 하지 않는다(시점이 튀지 않게)
  let rest: Drag | null = null;
  // DRAG_THROUGH 버튼을 누른 채 아직 끌지 않은 포인터
  const presses = new Map<number, Drag>();
  // 버튼에서 시작해 끈 뒤에도 브라우저에 따라 그 버튼에 click이 온다. 다음에 다시 누를 때까지 막는다
  let swallowClick = false;
  let yaw = 0;
  let pitch = 0;
  let zoom = 1;

  const emit = (event: ActionEvent) => {
    for (const cb of [...listeners[event]]) cb();
  };

  const markRun = () => view.setRun(!runAllowed ? 'off' : joyRun ? 'on' : 'ready');

  /** 조이스틱을 댄 곳에서 (dx, dy) 쪽 화면 끝까지의 거리(px) */
  const roomToward = (from: Drag, dx: number, dy: number, dist: number) => {
    const rect = target.getBoundingClientRect();
    const x = dx < 0 ? from.startX - rect.left : rect.right - from.startX;
    const y = dy < 0 ? from.startY - rect.top : rect.bottom - from.startY;
    return Math.min(
      dx === 0 ? Infinity : (x * dist) / Math.abs(dx),
      dy === 0 ? Infinity : (y * dist) / Math.abs(dy),
    );
  };

  const endJoystick = () => {
    joystick = null;
    joyRun = false;
    markRun();
    joyMove = { x: 0, z: 0 };
    view.hide();
  };

  const surfaceShown = () => getComputedStyle(surface).visibility !== 'hidden';

  const dragThrough = (el: EventTarget | null) =>
    el instanceof Element ? el.closest<HTMLElement>(`[${DRAG_THROUGH_ATTR}]`) : null;

  const startsGesture = (el: EventTarget | null) =>
    el instanceof Element &&
    (dragThrough(el) !== null || (surface.contains(el) && !el.closest(INTERACTIVE))) &&
    surfaceShown();

  const onLeftHalf = (x: number) => {
    const rect = target.getBoundingClientRect();
    return x < rect.left + rect.width / 2;
  };

  const span = (a: Drag, b: Drag) => Math.hypot(a.lastX - b.lastX, a.lastY - b.lastY);

  const startPinch = (a: Drag, b: Drag) => {
    pinch = { a, b, span: span(a, b) };
    look = null;
    rest = null;
    // 두 번째 손가락이 닿기 전 첫 손가락이 끈 시점 회전은 버린다
    yaw = 0;
    pitch = 0;
  };

  const begin = (drag: Drag) => {
    if (!drag.mouse && onLeftHalf(drag.startX)) {
      if (joystick) return;
      joystick = drag;
      view.show(drag.startX, drag.startY);
    } else {
      if (pinch) return;
      // 여기 오는 터치는 오른쪽 절반: 시점 드래그(또는 핀치에서 남은) 손가락과 핀치를 이룬다
      const partner = look ?? rest;
      if (partner && partner.id !== drag.id && !partner.mouse && !drag.mouse) {
        startPinch(partner, drag);
      } else if (look) return;
      else look = drag;
    }
    try {
      target.setPointerCapture(drag.id);
    } catch {
      // 합성 이벤트나 이미 끝난 포인터는 잡을 수 없지만 창 리스너로 계속 받는다
    }
  };

  const pressToDrag = (press: Drag) => {
    presses.delete(press.id);
    swallowClick = true;
    // 끌기만 한 버튼에 포커스가 남으면 다음 Enter가 그 버튼을 누른다
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && dragThrough(focused)) focused.blur();
    begin(press);
  };

  const onPointerDown = (e: PointerEvent) => {
    if (!startsGesture(e.target)) return;
    const drag: Drag = {
      id: e.pointerId,
      mouse: e.pointerType === 'mouse',
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
    };
    if (!drag.mouse && e.isPrimary) {
      // 다른 터치가 없는 첫 손가락: 놓친 pointerup으로 남은 터치 상태(유령 손가락)를 비운다
      endJoystick();
      if (look && !look.mouse) look = null;
      pinch = null;
      rest = null;
      presses.clear();
    }
    if (dragThrough(e.target)) {
      swallowClick = false;
      presses.set(drag.id, drag);
      return;
    }
    // 오른쪽 버튼을 누른 채 곁에 두 번째 손가락을 대면 핀치다
    if (!drag.mouse && !onLeftHalf(drag.startX))
      for (const press of [...presses.values()])
        if (!press.mouse && !onLeftHalf(press.startX)) pressToDrag(press);
    begin(drag);
  };

  const onPointerMove = (e: PointerEvent) => {
    const press = presses.get(e.pointerId);
    if (press) {
      if (Math.hypot(e.clientX - press.startX, e.clientY - press.startY) <= TAP_SLOP_PX) return;
      pressToDrag(press);
    }
    if (joystick?.id === e.pointerId) {
      const dx = e.clientX - joystick.startX;
      const dy = e.clientY - joystick.startY;
      joyMove = joystickVector(dx, dy);
      const dist = Math.hypot(dx, dy);
      joyRun = joystickRuns(dist, roomToward(joystick, dx, dy, dist), joyRun);
      markRun();
      view.moveKnob(dx, dy);
    } else if (pinch && (pinch.a.id === e.pointerId || pinch.b.id === e.pointerId)) {
      const moved = pinch.a.id === e.pointerId ? pinch.a : pinch.b;
      moved.lastX = e.clientX;
      moved.lastY = e.clientY;
      const now = span(pinch.a, pinch.b);
      if (now > 0 && pinch.span > 0) zoom *= (pinch.span / now) ** ZOOM_INPUT_TUNING.touchPower;
      pinch.span = now;
    } else if (rest?.id === e.pointerId) {
      rest.lastX = e.clientX;
      rest.lastY = e.clientY;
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
    presses.delete(e.pointerId);
    if (joystick?.id === e.pointerId) endJoystick();
    if (look?.id === e.pointerId) look = null;
    if (rest?.id === e.pointerId) rest = null;
    if (pinch && (pinch.a.id === e.pointerId || pinch.b.id === e.pointerId)) {
      rest = pinch.a.id === e.pointerId ? pinch.b : pinch.a;
      pinch = null;
    }
  };

  const onClick = (e: MouseEvent) => {
    // detail 0은 키보드·보조 기술로 누른 것이다
    if (!swallowClick || e.detail === 0 || !dragThrough(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
  };

  const onWheel = (e: WheelEvent) => {
    if (!startsGesture(e.target)) return;
    const px = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * WHEEL_LINE_PX : e.deltaY;
    const perPx = e.ctrlKey ? ZOOM_INPUT_TUNING.trackpadPerPx : ZOOM_INPUT_TUNING.wheelPerPx;
    zoom *= Math.exp(px * perPx);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (isTypingTarget(e.target) || !surfaceShown()) return;
    const code = e.code;
    if (MOVE_KEYS.has(code) || ACT_KEYS.has(code)) e.preventDefault();
    if (MOVE_KEYS.has(code)) keys.add(code);
    if (RUN_KEYS.has(code)) runKeys.add(code);
    if (e.repeat) return;
    if (ACT_KEYS.has(code)) {
      actKeys.add(code);
      emit('act');
    }
    const event = KEY_EVENTS[code];
    if (event) emit(event);
  };

  const onKeyUp = (e: KeyboardEvent) => {
    keys.delete(e.code);
    actKeys.delete(e.code);
    runKeys.delete(e.code);
  };

  const releaseAll = () => {
    keys.clear();
    actKeys.clear();
    runKeys.clear();
    endJoystick();
    look = null;
    pinch = null;
    rest = null;
    presses.clear();
    zoom = 1;
  };
  const onVisibility = () => {
    if (document.hidden) releaseAll();
  };

  target.addEventListener('pointerdown', onPointerDown);
  target.addEventListener('wheel', onWheel, { passive: true });
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerEnd);
  window.addEventListener('pointercancel', onPointerEnd);
  window.addEventListener('click', onClick, true);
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
    get run() {
      return runAllowed && (joyRun || (runKeys.size > 0 && keys.size > 0));
    },
    allowRun(allowed) {
      if (allowed === runAllowed) return;
      runAllowed = allowed;
      markRun();
    },
    get cameraDelta() {
      const d = { yaw, pitch };
      yaw = 0;
      pitch = 0;
      return d;
    },
    get zoom() {
      const z = zoom;
      zoom = 1;
      return z;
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
      target.removeEventListener('wheel', onWheel);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseAll);
      document.removeEventListener('visibilitychange', onVisibility);
      for (const set of Object.values(listeners)) set.clear();
      view.dispose();
    },
  };
}
