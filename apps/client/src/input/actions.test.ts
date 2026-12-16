import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createActionStream, type ActionStream } from './actions';
import { dragToCameraDelta } from './cameraDrag';
import { JOYSTICK_DEAD_ZONE, JOYSTICK_MAX_RADIUS, joystickVector } from './joystick';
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
  init: { id: number; x: number; y: number; kind?: string; target?: EventTarget },
) {
  const e = new PointerEvent(type, {
    pointerId: init.id,
    clientX: init.x,
    clientY: init.y,
    pointerType: init.kind ?? 'touch',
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

    key('keydown', 'KeyM');
    expect(onMap).toHaveBeenCalledTimes(1);
    key('keyup', 'KeyM');
    off();
    key('keydown', 'KeyM');
    expect(onMap).toHaveBeenCalledTimes(1);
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
