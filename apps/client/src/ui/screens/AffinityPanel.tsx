import { AFFINITY_LEVELS, DAILY_AFFINITY_CAP, INTERACTIONS } from '@psv/shared';
import { affinityProgress, todayAffinityGained } from '@psv/game-core';
import { Lock } from 'lucide-react';
import { useProgressStore } from '@/store/progress';
import { cn } from '@/ui/cn';
import { Sheet, SheetContent } from '@/ui/components/Sheet';

const DEFS = Object.values(INTERACTIONS);

/** 친밀도 패널: 오늘 얻은 양과 단계 7개(단계별로 열리는 상호작용). 잠긴 단계는 "N단계에서 열림" */
export function AffinityPanel({
  open,
  onOpenChange,
  now = Date.now,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  now?: () => number;
}) {
  const points = useProgressStore((s) => s.progress?.affinityPoints ?? 0);
  const affinityDay = useProgressStore((s) => s.progress?.affinityDay);
  const current = affinityProgress(points).level.level;
  const today = affinityDay ? todayAffinityGained({ affinityDay }, now()) : 0;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent title="친밀도">
        <p className="px-2 pb-1 text-caption text-fg-dim">
          오늘 {today}/{DAILY_AFFINITY_CAP}
        </p>
        <p className="px-2 pb-1 text-caption break-keep text-fg-dim">
          씅질이와 놀아 주면 친밀도가 쌓여요 (하루 최대 {DAILY_AFFINITY_CAP})
        </p>
        <ol
          aria-label="친밀도 단계"
          className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2 pb-1"
        >
          {AFFINITY_LEVELS.map((def) => {
            const locked = def.level > current;
            const opened = DEFS.filter((d) => d.minLevel === def.level);
            return (
              <li
                key={def.level}
                aria-current={def.level === current ? 'step' : undefined}
                className={cn(
                  'rounded-ui border px-2 py-1 text-caption',
                  def.level === current ? 'border-accent bg-accent/10' : 'border-line',
                  locked && 'text-fg-dim',
                )}
              >
                <p className="flex items-center justify-between gap-2 font-semibold text-fg">
                  <span>
                    {def.level}단계 · {def.name}
                  </span>
                  {locked && (
                    <span className="flex shrink-0 items-center gap-1 font-medium text-fg-dim">
                      <Lock aria-hidden className="size-3" />
                      {def.level}단계에서 열림
                    </span>
                  )}
                </p>
                {opened.length > 0 ? (
                  <ul className="break-keep">
                    {opened.map((d) => (
                      <li key={d.id}>
                        {d.label}{' '}
                        <span className="text-fg-dim">
                          +{d.affinity} · 하루 {d.dailyLimit}번
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>새로 열리는 것 없음</p>
                )}
              </li>
            );
          })}
        </ol>
      </SheetContent>
    </Sheet>
  );
}
