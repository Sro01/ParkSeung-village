/** 이보다 움직이면 누른 것이 아니라 끈 것이다 */
export const TAP_SLOP_PX = 8;

interface Press {
  button: HTMLButtonElement;
  x: number;
  y: number;
  /** 누르는 동안 다른 손가락도 닿아 있었다 */
  shared: boolean;
}

/**
 * 다른 손가락이 화면에 닿아 있으면(조이스틱을 쥔 채 등) 브라우저가 버튼 탭의 click을 내지 않는다.
 * 그런 탭이 같은 버튼에서 끝나면 click을 대신 낸다. 시트·대화상자까지 모든 버튼에 적용된다.
 */
export function installMultiTouchTap(): () => void {
  const presses = new Map<number, Press>();
  // 방금 대신 눌러 준 버튼. 브라우저도 click을 내면 두 번 눌리므로 막는다
  let pressed: HTMLButtonElement | null = null;

  const onDown = (e: PointerEvent) => {
    pressed = null;
    if (e.pointerType !== 'touch') return;
    // 첫 손가락이면 다른 터치는 없다: 놓친 pointerup으로 남은 누름을 비운다
    if (e.isPrimary) presses.clear();
    else for (const press of presses.values()) press.shared = true;
    const button = e.target instanceof Element ? e.target.closest('button') : null;
    if (button)
      presses.set(e.pointerId, { button, x: e.clientX, y: e.clientY, shared: !e.isPrimary });
  };

  const onMove = (e: PointerEvent) => {
    const press = presses.get(e.pointerId);
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > TAP_SLOP_PX)
      presses.delete(e.pointerId);
  };

  const onUp = (e: PointerEvent) => {
    const press = presses.get(e.pointerId);
    presses.delete(e.pointerId);
    if (!press?.shared) return;
    const { button } = press;
    // 터치의 target은 손가락이 옮겨 가도 처음 버튼이다. 버튼이 아니면 조이스틱·카메라가 포인터를 가져간 것이다
    if (!(e.target instanceof Node && button.contains(e.target))) return;
    if (!button.contains(document.elementFromPoint(e.clientX, e.clientY))) return;
    pressed = button;
    // Radix 탭은 click이 아니라 mousedown에서 바뀐다
    if (!button.disabled)
      button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    button.click();
  };

  const onCancel = (e: PointerEvent) => {
    presses.delete(e.pointerId);
  };

  const onClick = (e: MouseEvent) => {
    // detail 0은 키보드·보조 기술이나 위에서 대신 낸 click이다
    if (e.detail === 0 || !pressed || !(e.target instanceof Node && pressed.contains(e.target)))
      return;
    e.preventDefault();
    e.stopPropagation();
  };

  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('pointermove', onMove, true);
  document.addEventListener('pointerup', onUp, true);
  document.addEventListener('pointercancel', onCancel, true);
  document.addEventListener('click', onClick, true);
  return () => {
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('pointermove', onMove, true);
    document.removeEventListener('pointerup', onUp, true);
    document.removeEventListener('pointercancel', onCancel, true);
    document.removeEventListener('click', onClick, true);
  };
}
