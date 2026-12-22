export type SwipeDir = 'left' | 'right' | 'up' | 'down';

/** 이만큼(px) 밀면 손을 떼기 전에 바로 발동한다 */
const SWIPE_MIN_PX = 24;
/** 이보다(px) 많이 움직였다 떼면 탭으로 보지 않는다(덜 민 스와이프) */
const TAP_MAX_PX = 10;
/** 이 시간(ms) 안에 밀어야 스와이프, 이 안에 떼어야 탭 */
export const SWIPE_WINDOW_MS = 400;

interface Finger {
  downMs: number;
  downX: number;
  downY: number;
  /** 처음 댄 자리에서 가장 멀리 간 거리 */
  moved: number;
  /** 스와이프를 재기 시작한 자리 */
  fromX: number;
  fromY: number;
  fromMs: number;
  lastX: number;
  lastY: number;
}

/**
 * el 위에서 시작한 손가락의 스와이프(네 방향)와 짧은 탭을 읽는다. 손가락 하나는 한 번만 발동하고,
 * 손가락마다 따로 세므로 다른 손가락이 화면에 얹혀 있어도 된다. 반환값은 해제.
 */
export function createSwipeInput(
  el: HTMLElement,
  on: { swipe(dir: SwipeDir): void; tap(clientX: number, rect: DOMRect): void },
): () => void {
  const fingers = new Map<number, Finger>();

  const onDown = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // 다른 터치가 없는 첫 손가락이면 뗀 것을 놓친 손가락을 비운다
    if (e.isPrimary) fingers.clear();
    fingers.set(e.pointerId, {
      downMs: e.timeStamp,
      downX: e.clientX,
      downY: e.clientY,
      moved: 0,
      fromX: e.clientX,
      fromY: e.clientY,
      fromMs: e.timeStamp,
      lastX: e.clientX,
      lastY: e.clientY,
    });
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // 합성 이벤트나 이미 끝난 포인터는 잡을 수 없지만 창 리스너로 계속 받는다
    }
  };

  const onMove = (e: PointerEvent) => {
    const f = fingers.get(e.pointerId);
    if (!f) return;
    if (e.timeStamp - f.fromMs > SWIPE_WINDOW_MS) {
      // 얹어 둔 손가락이 천천히 밀린 거리는 버리고 지금 움직임부터 다시 잰다
      f.fromX = f.lastX;
      f.fromY = f.lastY;
      f.fromMs = e.timeStamp;
    }
    f.lastX = e.clientX;
    f.lastY = e.clientY;
    f.moved = Math.max(f.moved, Math.hypot(e.clientX - f.downX, e.clientY - f.downY));
    const dx = e.clientX - f.fromX;
    const dy = e.clientY - f.fromY;
    if (Math.hypot(dx, dy) < SWIPE_MIN_PX) return;
    fingers.delete(e.pointerId);
    if (Math.abs(dx) >= Math.abs(dy)) on.swipe(dx < 0 ? 'left' : 'right');
    else on.swipe(dy < 0 ? 'up' : 'down');
  };

  const onUp = (e: PointerEvent) => {
    // 빠른 스와이프는 마지막 이동이 pointerup에만 실려 오기도 한다
    onMove(e);
    const f = fingers.get(e.pointerId);
    if (!f) return;
    fingers.delete(e.pointerId);
    if (f.moved <= TAP_MAX_PX && e.timeStamp - f.downMs <= SWIPE_WINDOW_MS)
      on.tap(e.clientX, el.getBoundingClientRect());
  };

  const onCancel = (e: PointerEvent) => {
    fingers.delete(e.pointerId);
  };

  const clear = () => fingers.clear();

  el.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('blur', clear);
  document.addEventListener('visibilitychange', clear);

  return () => {
    clear();
    el.removeEventListener('pointerdown', onDown);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('blur', clear);
    document.removeEventListener('visibilitychange', clear);
  };
}
