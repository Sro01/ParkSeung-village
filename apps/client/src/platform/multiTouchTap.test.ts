import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createActionStream } from '@/input/actions';
import { installMobileGuards } from './mobileGuards';

type Type = 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel';

describe('여러 손가락 탭', () => {
  let root: HTMLDivElement;
  let button: HTMLButtonElement;
  let icon: HTMLSpanElement;
  let under: Element | null;
  let remove: () => void;
  const onClick = vi.fn();
  const hadElementFromPoint = 'elementFromPoint' in document;

  const send = (type: Type, id: number, target: Element, x = 600, y = 200) =>
    target.dispatchEvent(
      new PointerEvent(type, {
        pointerId: id,
        pointerType: 'touch',
        isPrimary: id === 1,
        clientX: x,
        clientY: y,
        bubbles: true,
        cancelable: true,
      }),
    );
  const browserClick = () =>
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));

  beforeEach(() => {
    root = document.createElement('div');
    button = document.createElement('button');
    icon = document.createElement('span');
    button.append(icon);
    // 시트·대화상자처럼 화면 루트 밖에 있는 버튼도 눌려야 한다
    document.body.append(root, button);
    onClick.mockReset();
    button.addEventListener('click', onClick);
    under = icon;
    // jsdom에는 배치가 없어 손가락 아래 요소를 정해 준다
    document.elementFromPoint = () => under;
    remove = installMobileGuards(root);
  });

  afterEach(() => {
    remove();
    root.remove();
    button.remove();
    if (!hadElementFromPoint) Reflect.deleteProperty(document, 'elementFromPoint');
  });

  it('다른 손가락이 닿아 있을 때 누르면 한 번 눌리고, 브라우저가 click을 또 내도 막는다', () => {
    send('pointerdown', 1, root, 100, 300);
    send('pointerdown', 2, icon);
    send('pointermove', 2, icon, 604, 203);
    expect(onClick).not.toHaveBeenCalled();
    send('pointerup', 2, icon, 604, 203);
    expect(onClick).toHaveBeenCalledTimes(1);
    browserClick();
    expect(onClick).toHaveBeenCalledTimes(1);

    send('pointerdown', 3, icon);
    send('pointerup', 3, icon);
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it('먼저 버튼을 누른 사이 다른 손가락이 닿아도 눌린다', () => {
    send('pointerdown', 1, icon);
    send('pointerdown', 2, root, 100, 300);
    send('pointerup', 1, icon);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('한 손가락 탭은 브라우저의 click에 맡긴다', () => {
    send('pointerdown', 1, icon);
    send('pointerup', 1, icon);
    expect(onClick).not.toHaveBeenCalled();
    browserClick();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('비활성 버튼, 버튼 밖에서 뗀 것, 끈 것, 스크롤로 취소된 것은 누르지 않는다', () => {
    const onMouseDown = vi.fn();
    button.addEventListener('mousedown', onMouseDown);
    send('pointerdown', 1, root, 100, 300);

    button.disabled = true;
    send('pointerdown', 2, icon);
    send('pointerup', 2, icon);
    button.disabled = false;

    send('pointerdown', 3, icon);
    under = root;
    send('pointerup', 3, icon, 606, 200);
    under = icon;

    send('pointerdown', 4, icon);
    send('pointermove', 4, icon, 620, 200);
    send('pointermove', 4, icon, 600, 200);
    send('pointerup', 4, icon);

    send('pointerdown', 5, icon);
    send('pointercancel', 5, icon);
    expect(onClick).not.toHaveBeenCalled();
    expect(onMouseDown).not.toHaveBeenCalled();
  });

  it('click이 아니라 mousedown에 바뀌는 탭도 바뀐다', () => {
    const onMouseDown = vi.fn();
    button.addEventListener('mousedown', onMouseDown);
    send('pointerdown', 1, root, 100, 300);
    send('pointerdown', 2, icon);
    send('pointerup', 2, icon);
    expect(onMouseDown).toHaveBeenCalledTimes(1);
  });

  it('떠 있는 버튼: 조이스틱을 쥔 채 누르면 한 번 눌리고, 핀치가 되면 눌리지 않는다', () => {
    button.dataset.dragThrough = '';
    root.append(button);
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 800, height: 400 }),
    );
    const captured = new Set<number>();
    root.setPointerCapture = (id) => void captured.add(id);
    const stream = createActionStream(root);

    send('pointerdown', 1, root, 100, 300);
    send('pointermove', 1, root, 300, 300);
    send('pointerdown', 2, icon);
    send('pointerup', 2, icon);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(stream.move.x).toBeCloseTo(1, 10);

    // 오른쪽 버튼 위 손가락 곁에 다른 손가락을 대면 핀치: 포인터를 루트가 가져간다
    send('pointerdown', 3, icon);
    send('pointerdown', 4, root, 700, 200);
    expect(captured.has(3)).toBe(true);
    send('pointerup', 3, root);
    send('pointerup', 4, root, 700, 200);
    expect(onClick).toHaveBeenCalledTimes(1);
    stream.dispose();
  });
});
