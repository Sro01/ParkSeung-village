import { INTERACTIONS, type InteractionDef } from '@psv/shared';
import { Lock, X } from 'lucide-react';
import { chooseInteraction, closeCatMenu, useCatStore } from '@/store/cat';
import { interactionMenu } from '@/store/catFlow';
import { useProgressStore } from '@/store/progress';
import { cn } from '@/ui/cn';
import { GameButton } from '@/ui/components/GameButton';

const ALL_DEFS: readonly InteractionDef[] = Object.values(INTERACTIONS);
const ITEM_ICON = { bugeo: '🐟', churu: '🍡' } as const;

/**
 * 씅질이 메뉴. 상호작용 정의를 그대로 돌며 항목을 그린다(정의를 더하면 메뉴에 자동으로 나온다).
 * 열린 것만 누를 수 있고, 잠긴 것은 필요 단계 이름과 함께 흐리게 보인다.
 */
export function InteractionMenu({
  defs = ALL_DEFS,
  now = Date.now,
  className,
}: {
  defs?: readonly InteractionDef[];
  now?: () => number;
  className?: string;
}) {
  const open = useCatStore((s) => s.menuOpen);
  const chased = useCatStore((s) => s.status.chased);
  const myExclusive = useCatStore((s) => s.status.exclusive);
  const grumpy = useCatStore((s) => s.status.mood === 'grumpy');
  const pending = useCatStore((s) => s.pending);
  const progress = useProgressStore((s) => s.progress);
  if (!open || !progress) return null;

  const items = interactionMenu(defs, { progress, nowMs: now(), chased, myExclusive, pending });
  return (
    <section
      data-ui
      role="dialog"
      aria-label="씅질이 메뉴"
      className={cn(
        'pointer-events-auto flex flex-col gap-2 rounded-game-lg border-4 border-ink bg-paper p-3 shadow-[0_5px_0_0_var(--color-ink)]',
        className,
      )}
    >
      <header className="flex items-center gap-2">
        <h2 className="text-xl font-extrabold">씅질이 이장님</h2>
        <GameButton
          variant="secondary"
          aria-label="메뉴 닫기"
          className="ml-auto h-10 min-h-10 w-10 px-0"
          onClick={closeCatMenu}
        >
          <X aria-hidden />
        </GameButton>
      </header>
      {grumpy && (
        <p role="note" className="rounded-game bg-danger/15 px-2 py-1 text-sm font-bold text-danger-deep">
          오늘 이장님 기분이 안 좋아 보인다… 맨팔로 만지면 물릴지도
        </p>
      )}
      <ul className="grid min-h-0 grid-cols-3 gap-2 overflow-y-auto overscroll-contain pt-2 pb-1">
        {items.map((item, i) => (
          <li key={`${item.id}-${i}`}>
            <button
              type="button"
              disabled={!item.enabled}
              aria-label={item.note ? `${item.label} (${item.note})` : item.label}
              onClick={() => chooseInteraction(item)}
              className={cn(
                'game-press relative flex h-full min-h-14 w-full flex-col items-center justify-center rounded-game border-3 border-ink px-1 py-1 text-center leading-tight font-extrabold',
                item.kind === 'end' ? 'bg-danger text-white' : 'bg-white text-ink',
                '[--press-color:var(--color-secondary-deep)] disabled:cursor-not-allowed',
                item.locked ? 'border-dashed opacity-45' : !item.enabled && 'opacity-60',
              )}
            >
              <span className="flex items-center gap-1 text-base break-keep">
                {item.locked && <Lock aria-hidden className="size-3.5 shrink-0" />}
                {item.label}
              </span>
              {item.note && <span className="text-xs font-bold opacity-80">{item.note}</span>}
              {item.needsItem && (
                <span className="absolute -top-2 -right-1 rounded-full border-2 border-ink bg-accent px-1.5 text-xs text-ink">
                  {ITEM_ICON[item.needsItem]} {item.count ?? 0}
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
