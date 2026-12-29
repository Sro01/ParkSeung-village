import { installMultiTouchTap } from './multiTouchTap';

function isEditable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')
  );
}

export function installMobileGuards(root: HTMLElement): () => void {
  const block = (e: Event) => e.preventDefault();
  const blockOutsideInputs = (e: Event) => {
    if (!isEditable(e.target)) e.preventDefault();
  };
  const blockMultiTouch = (e: TouchEvent) => {
    // 스크롤이 이미 시작된 터치는 막을 수 없고, 막으려 하면 브라우저가 경고를 낸다
    if (e.touches.length > 1 && e.cancelable) e.preventDefault();
  };
  const blockCtrlWheel = (e: WheelEvent) => {
    if (e.ctrlKey) e.preventDefault();
  };

  // iOS 사파리는 user-scalable=no를 무시하므로 확대 제스처를 이벤트 단계에서 막는다
  const docListeners: [string, EventListener][] = [
    ['gesturestart', block],
    ['gesturechange', block],
    ['gestureend', block],
    ['dblclick', block],
    ['touchstart', blockMultiTouch as EventListener],
    ['touchmove', blockMultiTouch as EventListener],
    ['wheel', blockCtrlWheel as EventListener],
  ];
  const rootListeners: [string, EventListener][] = [
    ['contextmenu', blockOutsideInputs],
    ['selectstart', blockOutsideInputs],
  ];

  const opts: AddEventListenerOptions = { passive: false };
  for (const [type, fn] of docListeners) document.addEventListener(type, fn, opts);
  for (const [type, fn] of rootListeners) root.addEventListener(type, fn, opts);
  const removeTap = installMultiTouchTap();

  return () => {
    removeTap();
    for (const [type, fn] of docListeners) document.removeEventListener(type, fn, opts);
    for (const [type, fn] of rootListeners) root.removeEventListener(type, fn, opts);
  };
}
