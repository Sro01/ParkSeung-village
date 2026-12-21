import { affinityProgress } from '@psv/game-core';
import { cn } from '@/ui/cn';

/** 친밀도 단계 이름 + 얇은 진행 바 + "다음 '○○'까지 N"(마지막 단계는 "집사 ✓"). 씅질이 메뉴 머리와 메뉴 서랍이 함께 쓴다 */
export function AffinityBar({ points, className }: { points: number; className?: string }) {
  const { level, next, toNext, ratio } = affinityProgress(points);
  return (
    <div className={cn('flex min-w-0 items-center gap-2 text-caption', className)}>
      <span
        className={cn(
          'shrink-0 rounded-chip px-1.5 py-0.5 font-semibold',
          next ? 'bg-fg/10 text-fg' : 'bg-accent text-on-accent',
        )}
      >
        {next ? level.name : `${level.name} ✓`}
      </span>
      <div
        role="progressbar"
        aria-label="친밀도 진행"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(ratio * 100)}
        className="h-1.5 min-w-10 flex-1 overflow-hidden rounded-full bg-fg/15"
      >
        <div className="h-full rounded-full bg-accent" style={{ width: `${ratio * 100}%` }} />
      </div>
      {next && (
        <span className="shrink-0 font-medium text-fg-dim">
          다음 &lsquo;{next.name}&rsquo;까지 {toNext}
        </span>
      )}
    </div>
  );
}
