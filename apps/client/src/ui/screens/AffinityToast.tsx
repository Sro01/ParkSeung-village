import { useEffect, useRef } from 'react';
import { dismissLevelUp, useCatStore } from '@/store/cat';
import { hudBlockRef } from '@/store/hud';
import { cn } from '@/ui/cn';
import { GameButton } from '@/ui/components/GameButton';

const LEVEL_UP_MS = 6000;
const GAIN_MS = 1400;

/** 단계 상승 카드(새 단계 이름 + 새로 열린 상호작용). 확인을 누르거나 6초 뒤 닫힌다 */
export function AffinityToast({ className }: { className?: string }) {
  const levelUp = useCatStore((s) => s.levelUp);
  useEffect(() => {
    if (!levelUp) return;
    const t = setTimeout(dismissLevelUp, LEVEL_UP_MS);
    return () => clearTimeout(t);
  }, [levelUp]);
  if (!levelUp) return null;
  return (
    <section
      ref={hudBlockRef}
      data-ui
      role="alertdialog"
      aria-label="친밀도 단계 상승"
      className={cn(
        'pointer-events-auto flex w-[min(340px,calc(100%-2*var(--edge)))] animate-fade-in items-center gap-2 rounded-panel border border-line bg-glass-strong py-2 pr-2 pl-3 text-fg shadow-sheet',
        className,
      )}
    >
      <div className="min-w-0 flex-1">
        <p className="text-caption font-semibold text-accent">친밀도 단계 상승!</p>
        <p className="text-title font-extrabold">
          {levelUp.level}단계 · {levelUp.name}
        </p>
        {levelUp.unlocked.length > 0 && (
          <p className="text-caption font-medium break-keep text-fg-dim">
            새로 할 수 있어요: {levelUp.unlocked.join(', ')}
          </p>
        )}
        {levelUp.coin > 0 && (
          <p data-coin-source="card" className="w-fit text-caption font-semibold text-fg">
            🪙 씅코인 +{levelUp.coin}
          </p>
        )}
      </div>
      <GameButton variant="secondary" size="sm" onClick={dismissLevelUp}>
        좋아요
      </GameButton>
    </section>
  );
}

/** 친밀도를 얻은 순간 "+N 💗"이 잠깐 떠올랐다 사라진다(DOM 애니메이션, React 상태는 값이 올 때만) */
export function GainPop({ className }: { className?: string }) {
  const gain = useCatStore((s) => s.gain);
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!gain || !el) return;
    // jsdom 등 animate가 없는 환경에서는 그냥 보였다 사라진다
    el.animate?.(
      [
        { opacity: 0, transform: 'translateY(12px) scale(0.8)' },
        { opacity: 1, transform: 'translateY(0) scale(1.1)', offset: 0.2 },
        { opacity: 1, transform: 'translateY(-6px) scale(1)', offset: 0.75 },
        { opacity: 0, transform: 'translateY(-18px) scale(1)' },
      ],
      { duration: GAIN_MS, easing: 'ease-out', fill: 'forwards' },
    );
  }, [gain]);
  if (!gain) return null;
  return (
    <p
      ref={ref}
      key={gain.key}
      aria-live="polite"
      className={cn(
        'pointer-events-none rounded-ui border border-line bg-glass-strong px-3 py-1.5 text-title font-extrabold text-fg text-shadow-scene opacity-0',
        className,
      )}
    >
      친밀도 +{gain.amount} 💗
    </p>
  );
}
