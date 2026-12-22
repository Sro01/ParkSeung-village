import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SWIPE_WINDOW_MS, createSwipeInput } from './swipe';

let el: HTMLDivElement;
let dispose: () => void;
const swipe = vi.fn();
const tap = vi.fn();

function fire(type: string, x: number, y: number, timeMs: number, init: PointerEventInit = {}) {
  const e = new PointerEvent(type, {
    pointerId: 1,
    pointerType: 'touch',
    isPrimary: true,
    clientX: x,
    clientY: y,
    bubbles: true,
    ...init,
  });
  Object.defineProperty(e, 'timeStamp', { value: timeMs });
  // 화면 밖으로 나가거나 버튼 위로 옮겨 간 손가락도 받아야 하므로 이동·끝은 창에서 낸다
  (type === 'pointerdown' ? el : window).dispatchEvent(e);
}

beforeEach(() => {
  swipe.mockClear();
  tap.mockClear();
  el = document.createElement('div');
  document.body.append(el);
  dispose = createSwipeInput(el, { swipe, tap });
});
afterEach(() => {
  dispose();
  el.remove();
});

describe('createSwipeInput', () => {
  it.each([
    [-30, 0, 'left'],
    [30, 0, 'right'],
    [0, -30, 'up'],
    [0, 30, 'down'],
    [40, 20, 'right'],
    [-10, -30, 'up'],
  ])('(%i, %i)px 밀면 큰 축 방향 %s', (dx, dy, dir) => {
    fire('pointerdown', 100, 100, 0);
    fire('pointermove', 100 + dx, 100 + dy, 100);
    // 손을 떼기 전에 이미 발동한다
    expect(swipe).toHaveBeenCalledExactlyOnceWith(dir);
    fire('pointerup', 100 + dx, 100 + dy, 120);
    expect(swipe).toHaveBeenCalledOnce();
    expect(tap).not.toHaveBeenCalled();
  });

  it('발동한 뒤 계속 밀어도 손을 뗄 때까지 다시 발동하지 않고, 다시 대면 된다', () => {
    fire('pointerdown', 100, 100, 0);
    for (let i = 1; i <= 10; i++) fire('pointermove', 100 + i * 20, 100 - i * 5, i * 16);
    fire('pointerup', 300, 50, 200);
    expect(swipe).toHaveBeenCalledOnce();
    fire('pointerdown', 100, 100, 300);
    fire('pointermove', 100, 140, 320);
    expect(swipe).toHaveBeenLastCalledWith('down');
    expect(swipe).toHaveBeenCalledTimes(2);
  });

  it('조금만 움직이고 바로 떼면 탭, 오래 누르고 있다 떼면 아무것도 아니다', () => {
    fire('pointerdown', 100, 100, 0);
    fire('pointermove', 110, 100, 50);
    fire('pointerup', 110, 100, 90);
    expect(tap).toHaveBeenCalledExactlyOnceWith(110, expect.anything());
    fire('pointerdown', 100, 100, 1000);
    fire('pointerup', 100, 100, 1001 + SWIPE_WINDOW_MS);
    expect(tap).toHaveBeenCalledOnce();
    expect(swipe).not.toHaveBeenCalled();
  });

  it('스와이프가 되기엔 짧게 밀고 떼면 탭도 스와이프도 아니다(되돌아와서 떼어도)', () => {
    fire('pointerdown', 100, 100, 0);
    fire('pointermove', 100, 120, 40);
    fire('pointerup', 100, 120, 80);
    fire('pointerdown', 100, 100, 1000);
    fire('pointermove', 100, 80, 1040);
    fire('pointermove', 100, 100, 1080);
    fire('pointerup', 100, 100, 1100);
    expect(tap).not.toHaveBeenCalled();
    expect(swipe).not.toHaveBeenCalled();
  });

  it('이동 이벤트 없이 떼는 순간에만 멀어진 빠른 스와이프도 읽는다', () => {
    fire('pointerdown', 100, 100, 0);
    fire('pointerup', 100, 40, 60);
    expect(swipe).toHaveBeenCalledExactlyOnceWith('up');
    expect(tap).not.toHaveBeenCalled();
  });

  it('얹어 둔 손가락이 천천히 밀리는 것은 무시하고, 그러다 휙 밀면 바로 발동한다', () => {
    fire('pointerdown', 100, 100, 0);
    // 초당 20px로 2초
    for (let i = 1; i <= 20; i++) fire('pointermove', 100 + i * 2, 100, i * 100);
    expect(swipe).not.toHaveBeenCalled();
    fire('pointermove', 140, 100, 2600);
    fire('pointermove', 140, 70, 2616);
    expect(swipe).toHaveBeenCalledExactlyOnceWith('up');
  });

  it('두 번째 손가락은 첫 손가락이 얹혀 있어도 따로 읽는다', () => {
    const second = { pointerId: 2, isPrimary: false };
    fire('pointerdown', 100, 100, 0);
    fire('pointerdown', 700, 100, 500, second);
    fire('pointermove', 700, 60, 530, second);
    expect(swipe).toHaveBeenCalledExactlyOnceWith('up');
    fire('pointermove', 60, 100, 560);
    expect(swipe).toHaveBeenLastCalledWith('left');
    expect(swipe).toHaveBeenCalledTimes(2);
  });

  it('취소되거나 화면이 가려진 손가락은 탭도 스와이프도 아니다', () => {
    fire('pointerdown', 100, 100, 0);
    fire('pointercancel', 100, 100, 20);
    fire('pointermove', 200, 100, 40);
    fire('pointerup', 200, 100, 60);
    fire('pointerdown', 100, 100, 100);
    document.dispatchEvent(new Event('visibilitychange'));
    fire('pointerup', 100, 100, 150);
    expect(swipe).not.toHaveBeenCalled();
    expect(tap).not.toHaveBeenCalled();
  });

  it('다른 곳에서 시작한 손가락과 마우스 오른쪽 버튼은 읽지 않고, 해제하면 멈춘다', () => {
    fire('pointermove', 200, 100, 10);
    fire('pointerup', 200, 100, 20);
    fire('pointerdown', 100, 100, 30, { pointerType: 'mouse', button: 2 });
    fire('pointermove', 200, 100, 40, { pointerType: 'mouse' });
    fire('pointerdown', 100, 100, 50);
    dispose();
    fire('pointermove', 200, 100, 60);
    fire('pointerdown', 100, 100, 70);
    fire('pointerup', 100, 100, 80);
    expect(swipe).not.toHaveBeenCalled();
    expect(tap).not.toHaveBeenCalled();
  });
});
