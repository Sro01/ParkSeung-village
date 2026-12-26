import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { snowDrag } from '@/render/sandbox/snow/snowRules';
import { aimSnow, endAim, throwSnow, turnAim } from '@/store/snow';

/** idle = 끌지 않음, aim = 겨누는 중, cancel = 가운데로 되돌려 지금 떼면 던지지 않음 */
export type ThrowPhase = 'idle' | 'aim' | 'cancel';

interface Press {
  id: number;
  x: number;
  y: number;
  lastX: number;
  lastY: number;
  dragged: boolean;
}

/**
 * 던지기 버튼: 톡 누르면(떼는 순간) 바로 던지고, 누른 채 끌면 겨누다 떼는 순간 던진다.
 * 손가락이 끊기거나 화면이 가려지거나 canAim이 꺼지면(얼음·앉기) 던지지 않고 취소한다
 */
export function useThrowPress(canAim: boolean) {
  const press = useRef<Press | null>(null);
  const [phase, setPhase] = useState<ThrowPhase>('idle');

  const cancel = () => {
    if (!press.current) return;
    if (press.current.dragged) endAim(false);
    press.current = null;
    setPhase('idle');
  };

  useEffect(() => {
    if (!canAim) cancel();
  }, [canAim]);

  useEffect(() => {
    const hidden = () => {
      if (document.hidden) cancel();
    };
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', hidden);
      if (press.current?.dragged) endAim(false);
      press.current = null;
    };
  }, []);

  const handlers = {
    onPointerDown(e: PointerEvent<HTMLButtonElement>) {
      if (e.button !== 0 || press.current || !canAim) return;
      press.current = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        dragged: false,
      };
      // 버튼 밖으로 끌어도 계속 받는다
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove(e: PointerEvent) {
      const p = press.current;
      if (p?.id !== e.pointerId) return;
      const drag = snowDrag(e.clientX - p.x, e.clientY - p.y);
      if (!drag && !p.dragged) return;
      p.dragged = true;
      turnAim(e.clientX - p.lastX, e.clientY - p.lastY);
      p.lastX = e.clientX;
      p.lastY = e.clientY;
      aimSnow(drag);
      setPhase(drag ? 'aim' : 'cancel');
    },
    onPointerUp(e: PointerEvent) {
      const p = press.current;
      if (p?.id !== e.pointerId) return;
      press.current = null;
      if (p.dragged) endAim(true);
      else throwSnow();
      setPhase('idle');
    },
    onPointerCancel(e: PointerEvent) {
      if (press.current?.id === e.pointerId) cancel();
    },
    onLostPointerCapture(e: PointerEvent) {
      if (press.current?.id === e.pointerId) cancel();
    },
    onClick(e: MouseEvent) {
      // 손가락·마우스는 위에서 이미 던졌다. 키보드·보조 기술의 누름(detail 0)만 받되,
      // 다른 손가락이 닿아 있을 때 대신 내는 click(multiTouchTap)은 누르는 중에 온다
      if (e.detail === 0 && !press.current) throwSnow();
    },
  };
  return { phase, handlers };
}
