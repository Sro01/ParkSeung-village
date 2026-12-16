import { useSandboxHud } from '@/store/hud';
import { skipReveal } from '@/store/room';
import { cn } from '@/ui/cn';
import { GameButton } from '@/ui/components/GameButton';

const CAPTION_SHADOW =
  '[text-shadow:0_3px_0_rgb(0_0_0/0.85),0_0_18px_rgb(0_0_0/0.55),2px_0_0_rgb(0_0_0/0.85),-2px_0_0_rgb(0_0_0/0.85)]';

/**
 * 반전 연출 위의 글자·건너뛰기. 연출이 단계를 바꿀 때만 다시 그린다(카메라는 3D가 움직인다).
 * 화면 전체가 터치를 받아 연출 동안 조이스틱·카메라 조작이 먹지 않는다.
 */
export function RevealOverlay() {
  const reveal = useSandboxHud((s) => s.reveal);
  if (!reveal) return null;
  const { phase, canSkip } = reveal;
  const bars = phase !== 'done';
  const showHint = phase === 'hint';
  const showTitle = phase === 'title' || phase === 'subtitle';
  const showSub = phase === 'subtitle';
  return (
    <div
      data-ui
      data-testid="reveal-overlay"
      className="pointer-events-auto fixed inset-0 z-(--z-dialog) select-none"
      onPointerDown={(e) => e.preventDefault()}
    >
      <div
        aria-hidden
        className={cn(
          'absolute inset-x-0 top-0 h-[11%] bg-black transition-transform duration-700',
          bars ? 'translate-y-0' : '-translate-y-full',
        )}
      />
      <div
        aria-hidden
        className={cn(
          'absolute inset-x-0 bottom-0 h-[11%] bg-black transition-transform duration-700',
          bars ? 'translate-y-0' : 'translate-y-full',
        )}
      />
      <div
        role="status"
        aria-live="assertive"
        className="absolute inset-x-0 bottom-[30%] pr-[calc(var(--safe-right)+var(--edge))] pl-[calc(var(--safe-left)+var(--edge))] flex flex-col items-center gap-1 text-center text-fg"
      >
        <p
          className={cn(
            'text-display font-extrabold transition-opacity duration-500',
            CAPTION_SHADOW,
            showHint ? 'opacity-100' : 'h-0 opacity-0',
          )}
        >
          {showHint && '사실…'}
        </p>
        <p
          className={cn(
            // 연출 자막은 글자 단계 밖의 큰 글자(화면 높이에 맞춰 32~48px)
            'text-[length:clamp(2rem,12vh,3rem)] font-extrabold tracking-tight transition-all duration-500',
            CAPTION_SHADOW,
            showTitle ? 'scale-100 opacity-100' : 'h-0 scale-110 opacity-0',
          )}
        >
          {showTitle && '사실 마을도 아님.'}
        </p>
        <p
          className={cn(
            'text-title font-semibold transition-opacity duration-700',
            CAPTION_SHADOW,
            showSub ? 'opacity-100' : 'h-0 opacity-0',
          )}
        >
          {showSub && '아파트 101동 앞마당이었다'}
        </p>
      </div>
      {canSkip && (
        <GameButton
          variant="hud"
          size="sm"
          className="absolute top-[calc(11%+8px)] right-[calc(var(--safe-right)+var(--edge))]"
          onClick={skipReveal}
        >
          건너뛰기
        </GameButton>
      )}
    </div>
  );
}
