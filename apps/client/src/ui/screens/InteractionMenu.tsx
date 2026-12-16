import { INTERACTIONS, type InteractionDef } from '@psv/shared';
import { Lock, X } from 'lucide-react';
import { useState } from 'react';
import { chooseInteraction, closeCatMenu, useCatStore } from '@/store/cat';
import { interactionMenu, type MenuItem } from '@/store/catFlow';
import { useProgressStore } from '@/store/progress';
import { cn } from '@/ui/cn';
import { GameButton } from '@/ui/components/GameButton';
import { IconButton } from '@/ui/components/IconButton';

const ALL_DEFS: readonly InteractionDef[] = Object.values(INTERACTIONS);
const ITEM_ICON = { bugeo: '🐟', churu: '🍡' } as const;

const nameOf = (item: MenuItem) => (item.note ? `${item.label} (${item.note})` : item.label);

/**
 * 씅질이 메뉴: 아래 한 줄 스트립. 상호작용 정의를 그대로 돌며 항목을 그린다(정의를 더하면 자동으로 나온다).
 * 지금 단계에서 열린 것만 가로로 늘어놓고, 잠긴 것은 "더 보기"를 눌렀을 때만 필요 단계 이름과 함께 흐리게 보인다.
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
  const [showLocked, setShowLocked] = useState(false);
  if (!open || !progress) return null;

  const items = interactionMenu(defs, { progress, nowMs: now(), chased, myExclusive, pending });
  const available = items.filter((i) => !i.locked);
  const locked = items.filter((i) => i.locked);
  return (
    <section
      data-ui
      role="dialog"
      aria-label="씅질이 메뉴"
      className={cn(
        'pointer-events-auto flex animate-sheet-bottom flex-col gap-1.5 rounded-panel border border-line bg-glass-strong p-2 text-fg shadow-sheet',
        className,
      )}
    >
      {grumpy && (
        <p role="note" className="px-1 text-caption font-semibold text-danger">
          오늘 이장님 기분이 안 좋아 보인다… 맨팔로 만지면 물릴지도
        </p>
      )}
      <div className="flex items-center gap-1">
        <ul className="flex min-w-0 flex-1 touch-pan-x gap-2 overflow-x-auto overscroll-contain">
          {available.map((item, i) => (
            <li key={`${item.id}-${i}`} className="shrink-0">
              <GameButton
                variant={item.kind === 'end' ? 'danger' : 'secondary'}
                disabled={!item.enabled}
                aria-label={nameOf(item)}
                onClick={() => chooseInteraction(item)}
                className="h-11 flex-col gap-0 px-3 leading-tight break-keep"
              >
                <span className="flex items-center gap-1.5">
                  {item.label}
                  {item.needsItem && (
                    <span className="text-caption font-medium">
                      {ITEM_ICON[item.needsItem]} {item.count ?? 0}
                    </span>
                  )}
                </span>
                {item.note && <span className="text-caption font-medium opacity-80">{item.note}</span>}
              </GameButton>
            </li>
          ))}
        </ul>
        {locked.length > 0 && (
          <GameButton
            variant="ghost"
            size="sm"
            aria-expanded={showLocked}
            onClick={() => setShowLocked(!showLocked)}
          >
            더 보기
          </GameButton>
        )}
        <IconButton label="메뉴 닫기" variant="ghost" onClick={closeCatMenu}>
          <X />
        </IconButton>
      </div>
      {showLocked && locked.length > 0 && (
        <ul
          aria-label="아직 잠긴 상호작용"
          className="grid max-h-14 touch-pan-y grid-cols-2 gap-x-2 overflow-y-auto overscroll-contain"
        >
          {locked.map((item, i) => (
            <li key={`${item.id}-${i}`}>
              <button
                type="button"
                disabled
                aria-label={nameOf(item)}
                className="flex h-7 w-full items-center gap-1.5 text-left text-caption text-fg-mute"
              >
                <Lock aria-hidden className="size-3.5 shrink-0" />
                <span className="truncate">{item.label}</span>
                {item.note && <span className="ml-auto shrink-0 font-medium">{item.note}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
