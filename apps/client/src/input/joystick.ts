import type { Vec2 } from '@psv/shared';

/** 엄지가 이만큼(px) 벗어나면 최대 속도 */
export const JOYSTICK_MAX_RADIUS = 56;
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

export interface JoystickView {
  show(clientX: number, clientY: number): void;
  moveKnob(dx: number, dy: number): void;
  hide(): void;
  dispose(): void;
}

const KNOB = 52;

/** 엄지를 댄 곳에 나타나는 조이스틱 그림. React 없이 transform만 바꾼다. */
export function createJoystickView(container: HTMLElement): JoystickView {
  const base = document.createElement('div');
  const knob = document.createElement('div');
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
  base.appendChild(knob);
  container.appendChild(base);

  return {
    show(clientX, clientY) {
      base.style.transform = `translate(${clientX - size / 2}px, ${clientY - size / 2}px)`;
      knob.style.transform = 'translate(0px, 0px)';
      base.style.display = 'block';
    },
    moveKnob(dx, dy) {
      const dist = Math.hypot(dx, dy);
      const k = dist > JOYSTICK_MAX_RADIUS ? JOYSTICK_MAX_RADIUS / dist : 1;
      knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
    },
    hide() {
      base.style.display = 'none';
    },
    dispose() {
      base.remove();
    },
  };
}
