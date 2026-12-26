import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createActionStream, type ActionStream } from './actions';
import { dragToCameraDelta } from './cameraDrag';
import {
  JOYSTICK_DEAD_ZONE,
  JOYSTICK_MAX_RADIUS,
  JOYSTICK_RUN_RADIUS,
  joystickRuns,
  joystickVector,
} from './joystick';
import { keysToMove } from './keyboard';

const len = (v: { x: number; z: number }) => Math.hypot(v.x, v.z);

describe('keysToMove', () => {
  it('아무 키도 없으면 정지', () => {
    expect(keysToMove(new Set())).toEqual({ x: 0, z: 0 });
  });

  it('W는 앞(-z), D는 오른쪽(+x)', () => {
    expect(keysToMove(new Set(['KeyW']))).toEqual({ x: 0, z: -1 });
    expect(keysToMove(new Set(['KeyD']))).toEqual({ x: 1, z: 0 });
    expect(keysToMove(new Set(['ArrowDown']))).toEqual({ x: 0, z: 1 });
    expect(keysToMove(new Set(['ArrowLeft']))).toEqual({ x: -1, z: 0 });
  });

  it('W+D는 길이 1의 대각선', () => {
    const v = keysToMove(new Set(['KeyW', 'KeyD']));
    expect(len(v)).toBeCloseTo(1, 10);
    expect(v.x).toBeCloseTo(Math.SQRT1_2, 10);
    expect(v.z).toBeCloseTo(-Math.SQRT1_2, 10);
  });

  it('반대 키는 상쇄된다', () => {
    expect(keysToMove(new Set(['KeyW', 'KeyS']))).toEqual({ x: 0, z: 0 });
    expect(keysToMove(new Set(['KeyA', 'KeyD', 'KeyW']))).toEqual({ x: 0, z: -1 });
    expect(keysToMove(new Set(['ArrowLeft', 'KeyD']))).toEqual({ x: 0, z: 0 });
  });

  it('WASD와 방향키가 같은 방향이면 두 번 세지 않는다', () => {
    expect(keysToMove(new Set(['KeyW', 'ArrowUp']))).toEqual({ x: 0, z: -1 });
  });
});

describe('joystickVector', () => {
  it('데드존 안은 0', () => {
    expect(joystickVector(JOYSTICK_DEAD_ZONE - 1, 0)).toEqual({ x: 0, z: 0 });
    expect(joystickVector(3, -3)).toEqual({ x: 0, z: 0 });
  });

  it('최대 반경 밖은 길이 1로 자른다', () => {
    const v = joystickVector(JOYSTICK_MAX_RADIUS * 3, JOYSTICK_MAX_RADIUS * 4);
    expect(len(v)).toBeCloseTo(1, 10);
    expect(v.x).toBeCloseTo(0.6, 10);
    expect(v.z).toBeCloseTo(0.8, 10);
  });

  it('데드존 경계에서 최대 반경까지 0→1로 이어지고 방향을 유지한다', () => {
    const mid = (JOYSTICK_DEAD_ZONE + JOYSTICK_MAX_RADIUS) / 2;
    const v = joystickVector(0, -mid);
    expect(v.x).toBeCloseTo(0, 10);
    expect(v.z).toBeCloseTo(-0.5, 10);
    expect(len(joystickVector(JOYSTICK_MAX_RADIUS, 0))).toBeCloseTo(1, 10);
  });

  it('화면 아래로 끌면 +z(뒤), 오른쪽이면 +x', () => {
    const v = joystickVector(0, JOYSTICK_MAX_RADIUS);
    expect(v.z).toBeCloseTo(1, 10);
  });
});

describe('dragToCameraDelta', () => {
  it('오른쪽 드래그는 yaw 감소, 아래 드래그는 pitch 증가', () => {
    const d = dragToCameraDelta(10, 10, 400);
    expect(d.yaw).toBeLessThan(0);
    expect(d.pitch).toBeGreaterThan(0);
  });

  it('화면 높이만큼 끌면 반 바퀴', () => {
    expect(dragToCameraDelta(-400, 0, 400).yaw).toBeCloseTo(Math.PI, 10);
  });
});

function pointer(
  type: string,
  init: {
    id: number;
    x: number;
    y: number;
    kind?: string;
    target?: EventTarget;
    primary?: boolean;
  },
) {
  const e = new PointerEvent(type, {
    pointerId: init.id,
    clientX: init.x,
    clientY: init.y,
    pointerType: init.kind ?? 'touch',
    isPrimary: init.primary ?? false,
    bubbles: true,
    cancelable: true,
    button: 0,
  });
  (init.target ?? window).dispatchEvent(e);
}

function joystickShown(container: HTMLElement): boolean {
  return [...container.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].some(
    (el) => el.style.display === 'block',
  );
}

function key(type: 'keydown' | 'keyup', code: string, target: EventTarget = window) {
  target.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true }));
}

describe('createActionStream', () => {
  let target: HTMLDivElement;
  let stream: ActionStream;

  beforeEach(() => {
    target = document.createElement('div');
    document.body.appendChild(target);
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 800, height: 400 }),
    );
    stream = createActionStream(target);
  });

  afterEach(() => {
    stream.dispose();
    target.remove();
  });

  it('cameraDelta는 읽으면 비워진다', () => {
    pointer('pointerdown', { id: 1, x: 100, y: 100, kind: 'mouse', target });
    pointer('pointermove', { id: 1, x: 140, y: 120, kind: 'mouse' });
    const first = stream.cameraDelta;
    expect(first.yaw).toBeLessThan(0);
    expect(first.pitch).toBeGreaterThan(0);
    expect(stream.cameraDelta).toEqual({ yaw: 0, pitch: 0 });
    pointer('pointermove', { id: 1, x: 150, y: 120, kind: 'mouse' });
    expect(stream.cameraDelta.yaw).toBeLessThan(0);
    pointer('pointerup', { id: 1, x: 150, y: 120, kind: 'mouse' });
    pointer('pointermove', { id: 1, x: 300, y: 300, kind: 'mouse' });
    expect(stream.cameraDelta).toEqual({ yaw: 0, pitch: 0 });
  });

  it('왼쪽 절반 터치는 조이스틱, 오른쪽 절반 터치는 카메라를 동시에 다룬다', () => {
    pointer('pointerdown', { id: 7, x: 100, y: 300, target });
    pointer('pointerdown', { id: 8, x: 600, y: 200, target });
    pointer('pointermove', { id: 7, x: 100 + JOYSTICK_MAX_RADIUS * 2, y: 300 });
    pointer('pointermove', { id: 8, x: 560, y: 200 });

    expect(stream.move.x).toBeCloseTo(1, 10);
    expect(stream.move.z).toBeCloseTo(0, 10);
    expect(stream.cameraDelta.yaw).toBeGreaterThan(0);

    pointer('pointerup', { id: 7, x: 0, y: 0 });
    expect(stream.move).toEqual({ x: 0, z: 0 });
    pointer('pointerup', { id: 8, x: 0, y: 0 });
  });

  it('data-ui 요소 위에서 시작한 터치는 가로채지 않는다', () => {
    const button = document.createElement('button');
    button.dataset.ui = '';
    const icon = document.createElement('span');
    button.appendChild(icon);
    target.appendChild(button);

    pointer('pointerdown', { id: 3, x: 100, y: 300, target: icon });
    pointer('pointermove', { id: 3, x: 300, y: 300 });
    expect(stream.move).toEqual({ x: 0, z: 0 });
  });

  it('표시 없는 버튼·링크·입력 위에서 시작한 포인터도 가로채지 않는다(포인터 캡처도 잡지 않는다)', () => {
    const capture = vi.spyOn(target, 'setPointerCapture');
    const plain = document.createElement('button');
    const link = Object.assign(document.createElement('a'), { href: '#x' });
    const role = document.createElement('div');
    role.setAttribute('role', 'button');
    const label = document.createElement('span');
    role.appendChild(label);
    target.append(plain, link, role);
    for (const [i, el] of [plain, link, label].entries()) {
      pointer('pointerdown', { id: 20 + i, x: 600, y: 200, kind: 'mouse', target: el });
      pointer('pointermove', { id: 20 + i, x: 500, y: 260, kind: 'mouse' });
      pointer('pointerdown', { id: 30 + i, x: 100, y: 300, target: el });
      pointer('pointermove', { id: 30 + i, x: 300, y: 300 });
    }
    expect(stream.cameraDelta).toEqual({ yaw: 0, pitch: 0 });
    expect(stream.move).toEqual({ x: 0, z: 0 });
    expect(capture).not.toHaveBeenCalled();
    expect(joystickShown(target)).toBe(false);
  });

  it('키보드 이동과 act·minimap 이벤트', () => {
    const onAct = vi.fn();
    const onMap = vi.fn();
    stream.on('act', onAct);
    const off = stream.on('minimap', onMap);

    key('keydown', 'KeyW');
    key('keydown', 'KeyD');
    expect(len(stream.move)).toBeCloseTo(1, 10);
    key('keyup', 'KeyW');
    key('keyup', 'KeyD');
    expect(stream.move).toEqual({ x: 0, z: 0 });

    key('keydown', 'Space');
    expect(stream.act).toBe(true);
    expect(onAct).toHaveBeenCalledTimes(1);
    key('keyup', 'Space');
    expect(stream.act).toBe(false);
    key('keydown', 'KeyE');
    expect(onAct).toHaveBeenCalledTimes(2);
    key('keyup', 'KeyE');

    const onView = vi.fn();
    stream.on('view', onView);
    key('keydown', 'KeyV');
    expect(onView).toHaveBeenCalledTimes(1);

    key('keydown', 'KeyM');
    expect(onMap).toHaveBeenCalledTimes(1);
    key('keyup', 'KeyM');
    off();
    key('keydown', 'KeyM');
    expect(onMap).toHaveBeenCalledTimes(1);
  });

  it('마을이 듣는 use는 E, jump는 Space만이고 꾹 눌러도 한 번이다', () => {
    const [onUse, onJump] = [vi.fn(), vi.fn()];
    stream.on('use', onUse);
    stream.on('jump', onJump);
    key('keydown', 'Space');
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', repeat: true }));
    expect(onUse).not.toHaveBeenCalled();
    expect(onJump).toHaveBeenCalledTimes(1);
    key('keydown', 'KeyE');
    expect(onUse).toHaveBeenCalledTimes(1);
    expect(onJump).toHaveBeenCalledTimes(1);
  });

  it('입력창에 타이핑하는 키는 무시한다', () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    const onAct = vi.fn();
    stream.on('act', onAct);
    key('keydown', 'KeyW', input);
    key('keydown', 'KeyE', input);
    expect(stream.move).toEqual({ x: 0, z: 0 });
    expect(onAct).not.toHaveBeenCalled();
    input.remove();
  });

  it('trigger로 HUD 버튼이 같은 이벤트를 낼 수 있다', () => {
    const onAct = vi.fn();
    stream.on('act', onAct);
    stream.trigger('act');
    expect(onAct).toHaveBeenCalledTimes(1);
  });

  it('창이 포커스를 잃으면 눌린 키를 놓는다', () => {
    key('keydown', 'KeyW');
    window.dispatchEvent(new Event('blur'));
    expect(stream.move).toEqual({ x: 0, z: 0 });
  });

  it('dispose 뒤에는 입력을 받지 않고 만든 DOM도 치운다', () => {
    const childCount = target.childElementCount;
    expect(childCount).toBeGreaterThan(0);
    stream.dispose();
    expect(target.childElementCount).toBe(0);
    key('keydown', 'KeyW');
    expect(stream.move).toEqual({ x: 0, z: 0 });
  });
});

describe('떠 있는 버튼(data-drag-through)', () => {
  let target: HTMLDivElement;
  let button: HTMLButtonElement;
  let stream: ActionStream;
  const onClick = vi.fn();
  const click = (detail = 1) =>
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }));

  beforeEach(() => {
    target = document.createElement('div');
    button = document.createElement('button');
    button.dataset.ui = '';
    button.dataset.dragThrough = '';
    onClick.mockReset();
    button.addEventListener('click', onClick);
    target.append(button);
    document.body.append(target);
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 800, height: 400 }),
    );
    stream = createActionStream(target);
  });

  afterEach(() => {
    stream.dispose();
    target.remove();
  });

  it.each(['touch', 'mouse'])('%s: 짧게 누르면 버튼이고 카메라는 돌지 않는다', (kind) => {
    pointer('pointerdown', { id: 1, x: 600, y: 200, kind, target: button, primary: true });
    pointer('pointermove', { id: 1, x: 604, y: 203, kind, primary: true });
    pointer('pointerup', { id: 1, x: 604, y: 203, kind, primary: true });
    click();
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(stream.cameraDelta).toEqual({ yaw: 0, pitch: 0 });
  });

  it('끌면 카메라가 돌고 click은 막히며 포커스도 남지 않는다. 다음에 누르면 다시 버튼이다', () => {
    button.focus();
    pointer('pointerdown', { id: 1, x: 600, y: 200, kind: 'mouse', target: button });
    pointer('pointermove', { id: 1, x: 560, y: 200, kind: 'mouse' });
    expect(stream.cameraDelta.yaw).toBeCloseTo(dragToCameraDelta(-40, 0, 400).yaw, 10);
    pointer('pointerup', { id: 1, x: 560, y: 200, kind: 'mouse' });
    click();
    expect(onClick).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(button);
    // 키보드로 누른 것은 막지 않는다
    click(0);
    expect(onClick).toHaveBeenCalledTimes(1);

    pointer('pointerdown', { id: 1, x: 600, y: 200, kind: 'mouse', target: button });
    pointer('pointerup', { id: 1, x: 600, y: 200, kind: 'mouse' });
    click();
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it('왼쪽 절반의 버튼에서 끌면 조이스틱이 된다', () => {
    pointer('pointerdown', { id: 1, x: 300, y: 200, target: button });
    expect(joystickShown(target)).toBe(false);
    pointer('pointermove', { id: 1, x: 300 + JOYSTICK_MAX_RADIUS * 2, y: 200 });
    expect(joystickShown(target)).toBe(true);
    expect(stream.move.x).toBeCloseTo(1, 10);
    pointer('pointerup', { id: 1, x: 0, y: 0 });
    expect(stream.move).toEqual({ x: 0, z: 0 });
  });

  it('첫 손가락이나 두 번째 손가락이 버튼 위여도 핀치가 된다', () => {
    pointer('pointerdown', { id: 1, x: 500, y: 200, target: button, primary: true });
    pointer('pointerdown', { id: 2, x: 600, y: 200, target });
    pointer('pointermove', { id: 2, x: 700, y: 200 });
    expect(stream.zoom).toBeCloseTo(0.5, 6);
    pointer('pointerup', { id: 1, x: 500, y: 200 });
    pointer('pointerup', { id: 2, x: 700, y: 200 });
    click();
    expect(onClick).not.toHaveBeenCalled();

    pointer('pointerdown', { id: 3, x: 500, y: 200, target, primary: true });
    pointer('pointerdown', { id: 4, x: 600, y: 200, target: button });
    pointer('pointermove', { id: 4, x: 700, y: 200 });
    expect(stream.zoom).toBeCloseTo(0.5, 6);
    expect(stream.cameraDelta).toEqual({ yaw: 0, pitch: 0 });
  });

  it('버튼 위에서 굴린 휠도 줌이 된다', () => {
    button.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true }));
    expect(stream.zoom).toBeGreaterThan(1);
  });
});

describe('핀치·휠 줌', () => {
  let target: HTMLDivElement;
  let stream: ActionStream;

  // 화면 800×400: x < 400은 왼쪽 절반(조이스틱), 그 밖은 오른쪽 절반(시점·핀치)
  beforeEach(() => {
    target = document.createElement('div');
    document.body.appendChild(target);
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 800, height: 400 }),
    );
    stream = createActionStream(target);
  });

  afterEach(() => {
    stream.dispose();
    target.remove();
  });

  const wheel = (deltaY: number, el: EventTarget = target) =>
    el.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }));

  it('처음에는 1이다', () => {
    expect(stream.zoom).toBe(1);
  });

  it('오른쪽 절반 두 손가락을 벌리면 zoom < 1이고 시점은 돌지 않는다(핀치 전 쌓인 회전도 버린다)', () => {
    pointer('pointerdown', { id: 1, x: 600, y: 200, target });
    pointer('pointermove', { id: 1, x: 560, y: 210 });
    pointer('pointerdown', { id: 2, x: 700, y: 200, target });
    pointer('pointermove', { id: 1, x: 500, y: 200 });
    pointer('pointermove', { id: 2, x: 760, y: 200 });
    const z = stream.zoom;
    expect(z).toBeLessThan(1);
    // 두 번째 손가락이 닿을 때 간격(첫 손가락은 그새 움직였다) → 260px
    expect(z).toBeCloseTo(Math.hypot(140, 10) / 260, 6);
    expect(stream.cameraDelta).toEqual({ yaw: 0, pitch: 0 });
  });

  it('오므리면 zoom > 1', () => {
    pointer('pointerdown', { id: 1, x: 500, y: 200, target });
    pointer('pointerdown', { id: 2, x: 700, y: 200, target });
    pointer('pointermove', { id: 2, x: 600, y: 200 });
    expect(stream.zoom).toBeCloseTo(2, 6);
  });

  it('zoom은 한 번 읽으면 다음은 1', () => {
    pointer('pointerdown', { id: 1, x: 500, y: 200, target });
    pointer('pointerdown', { id: 2, x: 700, y: 200, target });
    pointer('pointermove', { id: 2, x: 750, y: 200 });
    expect(stream.zoom).not.toBe(1);
    expect(stream.zoom).toBe(1);
  });

  it('핀치에서 한 손가락을 떼면 남은 손가락은 뗄 때까지 시점도 줌도 움직이지 않는다', () => {
    pointer('pointerdown', { id: 1, x: 500, y: 200, target });
    pointer('pointerdown', { id: 2, x: 700, y: 200, target });
    pointer('pointermove', { id: 2, x: 750, y: 200 });
    void stream.zoom;
    pointer('pointerup', { id: 2, x: 750, y: 200 });
    pointer('pointermove', { id: 1, x: 420, y: 300 });
    pointer('pointermove', { id: 1, x: 700, y: 100 });
    expect(stream.cameraDelta).toEqual({ yaw: 0, pitch: 0 });
    expect(stream.zoom).toBe(1);
    pointer('pointerup', { id: 1, x: 700, y: 100 });
    // 다 떼고 새로 짚으면 다시 시점 드래그
    pointer('pointerdown', { id: 3, x: 600, y: 200, target });
    pointer('pointermove', { id: 3, x: 560, y: 200 });
    expect(stream.cameraDelta.yaw).toBeGreaterThan(0);
  });

  it('남은 손가락 곁에 다시 손가락을 대면 또 핀치다(시점은 돌지 않는다)', () => {
    pointer('pointerdown', { id: 1, x: 500, y: 200, target });
    pointer('pointerdown', { id: 2, x: 700, y: 200, target });
    pointer('pointerup', { id: 2, x: 700, y: 200 });
    pointer('pointermove', { id: 1, x: 520, y: 200 });
    pointer('pointerdown', { id: 3, x: 620, y: 200, target });
    pointer('pointermove', { id: 3, x: 720, y: 200 });
    expect(stream.zoom).toBeCloseTo(100 / 200, 6);
    expect(stream.cameraDelta).toEqual({ yaw: 0, pitch: 0 });
  });

  it('남은 손가락의 pointerup을 놓쳐도 다음 첫 손가락(isPrimary)은 유령과 핀치를 이루지 않고 시점을 돌린다', () => {
    pointer('pointerdown', { id: 1, x: 500, y: 200, target, primary: true });
    pointer('pointerdown', { id: 2, x: 700, y: 200, target });
    pointer('pointerup', { id: 2, x: 700, y: 200 });
    // id 1의 pointerup이 오지 않았다
    pointer('pointerdown', { id: 3, x: 600, y: 200, target, primary: true });
    pointer('pointermove', { id: 3, x: 560, y: 200 });
    expect(stream.zoom).toBe(1);
    expect(stream.cameraDelta.yaw).toBeGreaterThan(0);
  });

  it('같은 id의 pointerdown이 두 번 와도 한 손가락은 핀치가 아니다', () => {
    pointer('pointerdown', { id: 1, x: 500, y: 200, target });
    pointer('pointerdown', { id: 1, x: 600, y: 200, target });
    pointer('pointermove', { id: 1, x: 560, y: 200 });
    expect(stream.zoom).toBe(1);
    // 처음 잡은 드래그(x 500)를 그대로 이어 오른쪽으로 60px
    expect(stream.cameraDelta.yaw).toBeLessThan(0);
  });

  it('세 번째 손가락은 핀치에 끼지 않는다', () => {
    pointer('pointerdown', { id: 1, x: 500, y: 200, target });
    pointer('pointerdown', { id: 2, x: 700, y: 200, target });
    pointer('pointerdown', { id: 3, x: 650, y: 300, target });
    pointer('pointermove', { id: 3, x: 450, y: 100 });
    expect(stream.zoom).toBe(1);
    expect(stream.cameraDelta).toEqual({ yaw: 0, pitch: 0 });
  });

  it('왼쪽+오른쪽 두 손가락은 핀치가 아니다: 벌려도 zoom 1, 이동과 시점이 그대로 동작', () => {
    pointer('pointerdown', { id: 7, x: 300, y: 300, target });
    pointer('pointerdown', { id: 8, x: 500, y: 200, target });
    pointer('pointermove', { id: 7, x: 300 - JOYSTICK_MAX_RADIUS * 2, y: 300 });
    pointer('pointermove', { id: 8, x: 700, y: 200 });
    expect(stream.zoom).toBe(1);
    expect(stream.move.x).toBeCloseTo(-1, 10);
    expect(stream.cameraDelta.yaw).toBeLessThan(0);
  });

  it('핀치 중에도 왼쪽 조이스틱은 이동을 낸다', () => {
    pointer('pointerdown', { id: 1, x: 500, y: 200, target });
    pointer('pointerdown', { id: 2, x: 700, y: 200, target });
    pointer('pointerdown', { id: 7, x: 100, y: 300, target });
    expect(stream.move).toEqual({ x: 0, z: 0 });
    pointer('pointermove', { id: 7, x: 100, y: 300 - JOYSTICK_MAX_RADIUS * 2 });
    pointer('pointermove', { id: 2, x: 750, y: 200 });
    expect(stream.move.z).toBeCloseTo(-1, 10);
    expect(stream.zoom).toBeLessThan(1);
    expect(stream.cameraDelta).toEqual({ yaw: 0, pitch: 0 });
    // 조이스틱을 떼도 핀치는 이어진다
    pointer('pointerup', { id: 7, x: 0, y: 0 });
    expect(stream.move).toEqual({ x: 0, z: 0 });
    pointer('pointermove', { id: 2, x: 600, y: 200 });
    expect(stream.zoom).toBeGreaterThan(1);
  });

  it('마우스 포인터는 핀치에 끼지 않는다(마우스 시점 드래그 + 오른쪽 터치)', () => {
    pointer('pointerdown', { id: 1, x: 500, y: 200, kind: 'mouse', target });
    pointer('pointerdown', { id: 2, x: 700, y: 200, target });
    pointer('pointermove', { id: 2, x: 780, y: 200 });
    pointer('pointermove', { id: 1, x: 460, y: 200, kind: 'mouse' });
    expect(stream.zoom).toBe(1);
    expect(stream.cameraDelta.yaw).toBeGreaterThan(0);
  });

  it('HUD 버튼 위에서 시작한 두 번째 손가락은 핀치가 아니다', () => {
    const button = document.createElement('button');
    target.appendChild(button);
    pointer('pointerdown', { id: 1, x: 500, y: 200, target });
    pointer('pointerdown', { id: 2, x: 700, y: 200, target: button });
    pointer('pointermove', { id: 2, x: 780, y: 200 });
    expect(stream.zoom).toBe(1);
  });

  it('휠을 아래로(deltaY 100) 굴리면 zoom > 1, 위로 굴리면 < 1', () => {
    wheel(100);
    const out = stream.zoom;
    expect(out).toBeGreaterThan(1);
    expect(out).toBeCloseTo(Math.exp(0.1), 6);
    expect(stream.zoom).toBe(1);
    wheel(-100);
    expect(stream.zoom).toBeLessThan(1);
  });

  it('트랙패드 핀치(ctrl+휠)는 벌린 배율만큼 거리를 줄인다', () => {
    // 크롬은 손가락을 2배로 벌리면 deltaY 합이 -100·ln 2가 되도록 보낸다
    for (let i = 0; i < 10; i++) {
      target.dispatchEvent(
        new WheelEvent('wheel', { deltaY: (-100 * Math.LN2) / 10, ctrlKey: true, bubbles: true }),
      );
    }
    expect(stream.zoom).toBeCloseTo(0.5, 6);
  });

  it('버튼 위의 휠은 줌하지 않는다', () => {
    const button = document.createElement('button');
    target.appendChild(button);
    wheel(100, button);
    expect(stream.zoom).toBe(1);
  });

  it('dispose 뒤에는 휠을 받지 않는다', () => {
    stream.dispose();
    wheel(100);
    expect(stream.zoom).toBe(1);
  });
});

describe('3D 뷰 표면(캔버스)이 있을 때', () => {
  let root: HTMLDivElement;
  let canvas: HTMLCanvasElement;
  let screenEl: HTMLElement;
  let button: HTMLButtonElement;
  let stream: ActionStream;

  beforeEach(() => {
    // App 구조: 루트 > [캔버스 칸 > canvas] + [화면(main) > 버튼]
    root = document.createElement('div');
    const canvasBox = document.createElement('div');
    canvas = document.createElement('canvas');
    canvas.style.visibility = 'hidden';
    canvasBox.appendChild(canvas);
    screenEl = document.createElement('main');
    button = document.createElement('button');
    button.textContent = '공개 채널 입장';
    screenEl.appendChild(button);
    root.append(canvasBox, screenEl);
    document.body.appendChild(root);
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 800, height: 400 }),
    );
    stream = createActionStream(root, canvas);
  });

  afterEach(() => {
    stream.dispose();
    root.remove();
  });

  it('뷰가 없어 캔버스가 숨어 있으면(온보딩·로비) 어디를 눌러도 조이스틱·카메라가 시작되지 않고 버튼 클릭이 버튼에 닿는다', () => {
    const capture = vi.spyOn(root, 'setPointerCapture');
    const onClick = vi.fn();
    button.addEventListener('click', onClick);
    for (const el of [canvas, screenEl, button]) {
      pointer('pointerdown', { id: 1, x: 100, y: 300, target: el });
      pointer('pointermove', { id: 1, x: 300, y: 300 });
      pointer('pointerup', { id: 1, x: 300, y: 300 });
      pointer('pointerdown', { id: 2, x: 600, y: 200, kind: 'mouse', target: el });
      pointer('pointermove', { id: 2, x: 500, y: 250, kind: 'mouse' });
      pointer('pointerup', { id: 2, x: 500, y: 250, kind: 'mouse' });
    }
    button.click();
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(stream.move).toEqual({ x: 0, z: 0 });
    expect(stream.cameraDelta).toEqual({ yaw: 0, pitch: 0 });
    expect(capture).not.toHaveBeenCalled();
    expect(joystickShown(root)).toBe(false);
  });

  it('뷰가 없으면 키보드를 가로채지 않는다(버튼의 Space·화면 스크롤이 그대로 동작)', () => {
    const onAct = vi.fn();
    stream.on('act', onAct);
    const space = new KeyboardEvent('keydown', { code: 'Space', bubbles: true, cancelable: true });
    button.dispatchEvent(space);
    key('keydown', 'KeyW');
    expect(space.defaultPrevented).toBe(false);
    expect(onAct).not.toHaveBeenCalled();
    expect(stream.move).toEqual({ x: 0, z: 0 });
  });

  it('뷰가 떠 있으면 캔버스 위 드래그만 카메라·조이스틱이 되고, 화면 요소 위는 그 요소의 것이다', () => {
    canvas.style.visibility = 'visible';
    pointer('pointerdown', { id: 3, x: 600, y: 200, kind: 'mouse', target: screenEl });
    pointer('pointermove', { id: 3, x: 500, y: 200, kind: 'mouse' });
    pointer('pointerup', { id: 3, x: 500, y: 200, kind: 'mouse' });
    expect(stream.cameraDelta).toEqual({ yaw: 0, pitch: 0 });

    pointer('pointerdown', { id: 4, x: 600, y: 200, kind: 'mouse', target: canvas });
    pointer('pointermove', { id: 4, x: 500, y: 200, kind: 'mouse' });
    expect(stream.cameraDelta.yaw).toBeGreaterThan(0);
    pointer('pointerup', { id: 4, x: 500, y: 200, kind: 'mouse' });

    pointer('pointerdown', { id: 5, x: 100, y: 300, target: canvas });
    expect(joystickShown(root)).toBe(true);
    pointer('pointermove', { id: 5, x: 100 + JOYSTICK_MAX_RADIUS * 2, y: 300 });
    expect(stream.move.x).toBeCloseTo(1, 10);
    pointer('pointerup', { id: 5, x: 0, y: 0 });

    key('keydown', 'KeyW');
    expect(stream.move).toEqual({ x: 0, z: -1 });
    key('keyup', 'KeyW');
  });
});

describe('달리기', () => {
  const FAR = 500;

  it('테두리까지는 걷고 점선까지 밀어야 달리며, 달리는 동안은 조금 돌아와도 이어진다', () => {
    expect(joystickRuns(JOYSTICK_MAX_RADIUS + 15, FAR, false)).toBe(false);
    expect(joystickRuns(JOYSTICK_RUN_RADIUS, FAR, false)).toBe(true);
    expect(joystickRuns(JOYSTICK_RUN_RADIUS - 10, FAR, true)).toBe(true);
    expect(joystickRuns(JOYSTICK_MAX_RADIUS, FAR, true)).toBe(false);
  });

  it('화면 끝 가까이에서는 덜 밀어도 되지만 걷기 최대보다는 더 밀어야 한다', () => {
    expect(joystickRuns(66, 74, false)).toBe(true);
    expect(joystickRuns(JOYSTICK_MAX_RADIUS, 40, false)).toBe(false);
  });

  it('받는 동안만 Shift+이동으로 달린다', () => {
    const target = document.createElement('div');
    document.body.appendChild(target);
    const stream = createActionStream(target);
    const press = (type: string, code: string) =>
      window.dispatchEvent(new KeyboardEvent(type, { code }));
    press('keydown', 'ShiftLeft');
    press('keydown', 'KeyW');
    expect(stream.run).toBe(false);
    stream.allowRun(true);
    expect(stream.run).toBe(true);
    press('keyup', 'KeyW');
    expect(stream.run).toBe(false);
    press('keydown', 'KeyW');
    window.dispatchEvent(new Event('blur'));
    press('keydown', 'KeyW');
    expect(stream.run).toBe(false);
    stream.dispose();
    target.remove();
  });
});
