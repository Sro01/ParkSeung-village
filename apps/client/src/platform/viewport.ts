import { useEffect, useState } from 'react';

export interface ViewportSize {
  width: number;
  height: number;
}

interface VisualViewportLike {
  width: number;
  height: number;
  scale: number;
}

interface WindowSizeLike {
  innerWidth: number;
  innerHeight: number;
}

export function computeViewportSize(
  vv: VisualViewportLike | null,
  win: WindowSizeLike,
): ViewportSize {
  // 핀치로 확대된 동안의 visualViewport는 화면 일부만 가리키므로 레이아웃 크기로 쓰지 않는다
  const usable = vv !== null && Math.abs(vv.scale - 1) < 0.01;
  const width = usable ? vv.width : win.innerWidth;
  const height = usable ? vv.height : win.innerHeight;
  return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
}

export function isPortrait(size: ViewportSize): boolean {
  return size.height > size.width;
}

function readViewportSize(): ViewportSize {
  return computeViewportSize(window.visualViewport ?? null, window);
}

export function useVisualViewportSize(): ViewportSize {
  const [size, setSize] = useState(readViewportSize);

  useEffect(() => {
    const update = () => {
      const next = readViewportSize();
      setSize((prev) => (prev.width === next.width && prev.height === next.height ? prev : next));
    };
    const vv = window.visualViewport;
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    update();
    return () => {
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  return size;
}
