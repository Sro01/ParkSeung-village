import { lazy, Suspense, useEffect, useRef, type RefObject } from 'react';
import { usePrefsStore } from '@/store/prefs';

const query = new URLSearchParams(window.location.search);
/** 주소에 ?measure가 있으면 1분 동안 재는 카드(그때만 받는다) */
const MeasureCard = query.has('measure') ? lazy(() => import('./MeasureCard')) : null;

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
    void import('@/render/stage').then(({ mountStage, setStageQuality }) => {
      if (cancelled) return;
      const unmountStage = mountStage(canvas, target, usePrefsStore.getState().quality);
      const offPrefs = usePrefsStore.subscribe((s, before) => {
        if (s.quality !== before.quality) setStageQuality(s.quality);
      });
      unmount = () => {
        offPrefs();
        unmountStage();
      };
    });
    return () => {
      cancelled = true;
      unmount?.();
    };
  }, [inputTarget]);

  return (
    <div className="absolute inset-0">
      <canvas ref={canvasRef} aria-hidden style={{ visibility: 'hidden' }} />
      {MeasureCard ? (
        <Suspense fallback={null}>
          <MeasureCard />
        </Suspense>
      ) : (
        // ?debug 상자에도 fps가 있다
        !query.has('debug') && <FpsMeter />
      )}
    </div>
  );
}

/** HUD는 화면 끝에서 12px 안쪽에서 시작하므로 그 위 틈에 얹으면 어느 화면에서도 겹치지 않는다 */
function FpsMeter() {
  const show = usePrefsStore((s) => s.showFps);
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!show || !el) return;
    let cancelled = false;
    let stop: (() => void) | null = null;
    void Promise.all([import('@/render/stage'), import('@/render/fpsMeter')])
      .then(async ([{ getStage }, { showFps }]) => {
        const { engine } = await getStage();
        if (!cancelled) stop = showFps(engine, el);
      })
      // 3D를 못 쓰는 기기의 안내는 3D가 필요한 화면이 한다
      .catch(() => undefined);
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [show]);

  return (
    <span
      ref={ref}
      aria-hidden
      data-testid="fps"
      className="pointer-events-none absolute top-(--safe-top) left-1/2 z-(--z-hud) -translate-x-1/2 rounded-b-chip bg-glass px-1.5 pt-px text-[10px] leading-[11px] font-semibold text-fg tabular-nums empty:hidden"
    />
  );
}
