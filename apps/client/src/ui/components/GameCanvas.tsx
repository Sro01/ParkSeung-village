import { useEffect, useRef, type RefObject } from 'react';

/**
 * 앱에 하나뿐인 3D 캔버스. 무대(@/render/stage)를 걸고 언마운트 때 정리한다.
 * 무대 모듈은 three를 끌고 오므로 동적 import로 초기 청크에서 뺀다. 띄운 뷰가 없으면 무대가 캔버스를 숨긴다.
 */
export function GameCanvas({ inputTarget }: { inputTarget: RefObject<HTMLElement | null> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const target = inputTarget.current;
    if (!canvas || !target) return;
    let cancelled = false;
    let unmount: (() => void) | null = null;
    void import('@/render/stage').then(({ mountStage }) => {
      if (!cancelled) unmount = mountStage(canvas, target);
    });
    return () => {
      cancelled = true;
      unmount?.();
    };
  }, [inputTarget]);

  return (
    <div className="absolute inset-0">
      <canvas ref={canvasRef} aria-hidden style={{ visibility: 'hidden' }} />
    </div>
  );
}
