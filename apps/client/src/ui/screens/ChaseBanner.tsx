import { flee366Days } from '@psv/game-core';
import { useEffect, useRef } from 'react';
import { useCatStore } from '@/store/cat';
import { BUGEO_PRICE } from '@psv/game-core';
import { noBugeoHint } from '@/store/catFlow';
import { hudBlockRef } from '@/store/hud';
import { useProgressStore } from '@/store/progress';
import { cn } from '@/ui/cn';

/** "N일째": 쫓기기 시작한 뒤 초당 6일씩(366일 도망과 같은 셈). 첫날은 1일째 */
export function chaseDay(elapsedMs: number): number {
  return Math.max(1, flee366Days(Math.max(0, elapsedMs)));
}

/**
 * 씅질이 배너: 쫓기는 중이면 "이장님에게 쫓기는 중… N일째"(날수는 ref로 바로 갱신),
 * 아니고 나에게 북어를 요구하시면 "이장님이 북어를 달라신다!".
 */
export function ChaseBanner({
  now = Date.now,
  className,
}: {
  now?: () => number;
  className?: string;
}) {
  const chasedSince = useCatStore((s) => s.chasedSince);
  const demanded = useCatStore((s) => s.status.demandedMe && !s.status.chased);
  const patReady = useCatStore((s) => s.chasePatReady);
  // 북어가 없어도 씅코인이 있으면 버튼이 사서 드린다
  const canGive = useProgressStore(
    (s) => (s.progress?.bugeo ?? 0) > 0 || (s.progress?.coin ?? 0) >= BUGEO_PRICE,
  );
  const statueReady = useCatStore((s) => s.statueReady);
  const dayRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (chasedSince === null) return;
    let raf = 0;
    let last = -1;
    const draw = () => {
      const day = chaseDay(now() - chasedSince);
      if (day !== last && dayRef.current) dayRef.current.textContent = String(day);
      last = day;
      raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [chasedSince, now]);

  if (chasedSince !== null) {
    return (
      <div
        ref={hudBlockRef}
        role="status"
        className={cn(
          'pointer-events-none flex flex-col items-center rounded-ui border border-line bg-glass-strong px-3 py-1 text-center text-shadow-scene',
          className,
        )}
      >
        <p className="text-body font-extrabold whitespace-nowrap text-danger">
          이장님에게 쫓기는 중… <span ref={dayRef} className="tabular-nums" />
          일째
        </p>
        <p className="text-caption font-semibold whitespace-nowrap text-fg-dim">
          {patReady
            ? '궁디팡팡으로 달래 드리자!'
            : canGive
              ? '북어를 드리고 궁디팡팡!'
              : noBugeoHint(statueReady)}
        </p>
      </div>
    );
  }
  if (!demanded) return null;
  return (
    <p
      ref={hudBlockRef}
      role="status"
      className={cn(
        'pointer-events-none rounded-ui border border-line bg-glass-strong px-3 py-2 text-body font-extrabold whitespace-nowrap text-accent text-shadow-scene',
        className,
      )}
    >
      이장님이 북어를 달라신다! 🐟
    </p>
  );
}
