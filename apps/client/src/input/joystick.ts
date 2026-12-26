import type { Vec2 } from '@psv/shared';

/** 엄지가 이만큼(px) 벗어나면 최대 속도 */
export const JOYSTICK_MAX_RADIUS = 56;
/** 엄지를 이만큼(px) 밀면 달린다. 걷기 최대(테두리)와 사이를 둬 힘껏 걸어도 넘어가지 않는다 */
export const JOYSTICK_RUN_RADIUS = 80;
// 한 번 달리면 이만큼(px) 더 돌아와야 걷는다. 경계에서 오락가락하지 않는다
const RUN_SLACK = 14;
// 화면 끝 가까이 댄 엄지도 달릴 수 있게, 끝에서 이만큼(px) 안까지만 밀면 된다
const EDGE_ROOM = 8;
/** 이 안(px)의 떨림은 무시한다 */
export const JOYSTICK_DEAD_ZONE = 8;

/** 엄지 시작점에서의 화면 변위(px, 아래가 +) → move. 데드존 밖에서 최대 반경까지 0→1, 그 밖은 1. */
export function joystickVector(dx: number, dy: number): Vec2 {
  const dist = Math.hypot(dx, dy);
  if (dist <= JOYSTICK_DEAD_ZONE) return { x: 0, z: 0 };
  const strength = Math.min(
    1,
    (dist - JOYSTICK_DEAD_ZONE) / (JOYSTICK_MAX_RADIUS - JOYSTICK_DEAD_ZONE),
  );
  return { x: (dx / dist) * strength, z: (dy / dist) * strength };
}

/** 엄지가 dist만큼 밀렸을 때 달리는지. room = 처음 댄 곳에서 미는 쪽 화면 끝까지(px), running = 지금 달리는 중 */
export function joystickRuns(dist: number, room: number, running: boolean): boolean {
  const from = Math.min(JOYSTICK_RUN_RADIUS, Math.max(JOYSTICK_MAX_RADIUS + 4, room - EDGE_ROOM));
  return dist >= (running ? from - RUN_SLACK : from);
}

/** off = 달릴 수 없는 때, ready = 더 밀면 달림, on = 달리는 중 */
export type RunMark = 'off' | 'ready' | 'on';

export interface JoystickView {
  show(clientX: number, clientY: number): void;
  moveKnob(dx: number, dy: number): void;
  setRun(mark: RunMark): void;
  hide(): void;
  dispose(): void;
}

const KNOB = 52;

/** 엄지를 댄 곳에 나타나는 조이스틱 그림(안쪽 원 = 걷기, 점선 원 = 달리기). React 없이 스타일만 바꾼다. */
export function createJoystickView(container: HTMLElement): JoystickView {
  const base = document.createElement('div');
  const knob = document.createElement('div');
  const rim = document.createElement('div');
  const size = JOYSTICK_MAX_RADIUS * 2;
  base.setAttribute('aria-hidden', 'true');
  Object.assign(base.style, {
    position: 'fixed',
    left: '0',
    top: '0',
    width: `${size}px`,
    height: `${size}px`,
    borderRadius: '50%',
    border: '1px solid var(--color-line-strong)',
    background: 'rgb(18 22 36 / 0.35)',
    boxSizing: 'border-box',
    pointerEvents: 'none',
    display: 'none',
    // 이름표(0) 위, HUD(10) 아래
    zIndex: '5',
  } satisfies Partial<CSSStyleDeclaration>);
  Object.assign(knob.style, {
    position: 'absolute',
    left: `${(size - KNOB) / 2 - 1}px`,
    top: `${(size - KNOB) / 2 - 1}px`,
    width: `${KNOB}px`,
    height: `${KNOB}px`,
    borderRadius: '50%',
    background: 'rgb(255 255 255 / 0.55)',
    boxShadow: '0 1px 3px rgb(0 0 0 / 0.35)',
    boxSizing: 'border-box',
  } satisfies Partial<CSSStyleDeclaration>);
  const reach = JOYSTICK_RUN_RADIUS - JOYSTICK_MAX_RADIUS + 1;
  Object.assign(rim.style, {
    position: 'absolute',
    inset: `${-reach}px`,
    borderRadius: '50%',
    boxSizing: 'border-box',
    display: 'none',
  } satisfies Partial<CSSStyleDeclaration>);
  let shown: RunMark = 'off';
  base.append(rim, knob);
  container.appendChild(base);

  return {
    show(clientX, clientY) {
      base.style.transform = `translate(${clientX - size / 2}px, ${clientY - size / 2}px)`;
      knob.style.transform = 'translate(0px, 0px)';
      base.style.display = 'block';
    },
    moveKnob(dx, dy) {
      const dist = Math.hypot(dx, dy);
      const most = shown === 'off' ? JOYSTICK_MAX_RADIUS : JOYSTICK_RUN_RADIUS;
      const k = dist > most ? most / dist : 1;
      knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
    },
    setRun(mark) {
      if (mark === shown) return;
      shown = mark;
      const on = mark === 'on';
      rim.style.display = mark === 'off' ? 'none' : 'block';
      rim.style.border = on
        ? '3px solid var(--color-accent)'
        : '2px dashed var(--color-line-strong)';
      base.style.borderColor = on ? 'var(--color-accent)' : 'var(--color-line-strong)';
      knob.style.background = on ? 'var(--color-accent)' : 'rgb(255 255 255 / 0.55)';
    },
    hide() {
      base.style.display = 'none';
    },
    dispose() {
      base.remove();
    },
  };
}
