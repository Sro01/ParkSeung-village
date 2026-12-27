import { INTERACTIONS, type InteractionDef } from '@psv/shared';
import { Lock, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { chooseInteraction, closeCatMenu, useCatStore } from '@/store/cat';
import { interactionMenu, type MenuItem } from '@/store/catFlow';
import { useHomeStore } from '@/store/home';
import { useProgressStore } from '@/store/progress';
import { cn } from '@/ui/cn';
import { GameButton } from '@/ui/components/GameButton';
import { IconButton } from '@/ui/components/IconButton';
import { AffinityBar } from './AffinityBar';
import { AffinityPanel } from './AffinityPanel';

const ALL_DEFS: readonly InteractionDef[] = Object.values(INTERACTIONS);
const ITEM_ICON = { bugeo: '🐟', churu: '🍡' } as const;

/**
 * 닫으려고 누른 손짓의 click은 처음 누른 것에만 간다.
 * 메뉴가 닫히며 손가락 밑에 다시 나타난 버튼("씅질이" 등)이 눌리면 안 된다
 */
function ignoreClickElsewhere(pressed: EventTarget | null): void {
  const done = new AbortController();
  const opts = { capture: true, signal: done.signal };
  const onClick = (e: MouseEvent) => {
    done.abort();
    if (e.detail === 0 || pressed === e.target) return;
    if (pressed instanceof Node && e.target instanceof Node && pressed.contains(e.target)) return;
    const button = pressed instanceof Element ? pressed.closest('button') : null;
    if (e.target instanceof Node && button?.contains(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
  };
  window.addEventListener('click', onClick, opts);
  window.addEventListener('pointerdown', () => done.abort(), opts);
}

const nameOf = (item: MenuItem) => (item.note ? `${item.label} (${item.note})` : item.label);

/** 메뉴 머리 한 줄. 누르면 친밀도 패널이 열린다(메뉴가 닫히면 이 컴포넌트와 함께 사라져 다시 열 때 저절로 떠 있지 않다) */
function AffinityHead({ points, now }: { points: number; now: () => number }) {
  const [panelOpen, setPanelOpen] = useState(false);
  return (
    <>
      {/* 눌림 영역만 위아래로 넓혀(44px) 줄 높이는 한 줄로 둔다 */}
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={panelOpen}
        onClick={() => setPanelOpen(true)}
        className="focus-ring relative cursor-pointer rounded-ui px-1 py-0.5 text-left before:absolute before:-inset-y-1.5 before:inset-x-0 before:content-['']"
      >
        <AffinityBar points={points} />
      </button>
      <AffinityPanel open={panelOpen} onOpenChange={setPanelOpen} now={now} />
    </>
  );
}

/**
 * 씅질이 메뉴: 아래 한 줄 스트립. 상호작용 정의를 그대로 돌며 항목을 그린다(정의를 더하면 자동으로 나온다).
 * 메뉴 밖(3D 화면·다른 버튼)을 누르거나 닫기를 누르거나 항목을 고를 때까지 열려 있고, 밖을 누른 손짓은 그대로 이어진다.
 * 지금 단계에서 열린 것만 가로로 늘어놓고, 잠긴 것은 "더 보기"를 눌렀을 때만 같은 줄 뒤쪽에 필요 단계 이름과 함께 흐리게 붙는다(줄 높이는 그대로).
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
  const home = useHomeStore((s) => s.room !== null);
  const progress = useProgressStore((s) => s.progress);
  const [showLocked, setShowLocked] = useState(false);
  const rowRef = useRef<HTMLUListElement>(null);
  // 메뉴 안에서 시작한 눌림인지. 메뉴가 띄운 친밀도 패널(포털)의 눌림도 React 트리로는 여기로 올라온다
  const inside = useRef(false);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!inside.current) {
        ignoreClickElsewhere(e.target);
        closeCatMenu();
      }
      inside.current = false;
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [open]);
  // 펼치면 잠긴 항목이 보이는 곳까지 줄을 밀어 준다(열린 항목이 많으면 화면 밖에 붙기 때문)
  useEffect(() => {
    const first = rowRef.current?.querySelector<HTMLElement>('[data-locked-first]');
    if (rowRef.current && first) rowRef.current.scrollLeft = first.offsetLeft;
  }, [showLocked]);
  if (!open || !progress) return null;

  const items = interactionMenu(defs, {
    progress,
    nowMs: now(),
    chased,
    myExclusive,
    pending,
    home,
  });
  const available = items.filter((i) => !i.locked);
  const locked = items.filter((i) => i.locked);
  return (
    <section
      data-ui
      role="dialog"
      aria-label="씅질이 메뉴"
      onPointerDown={() => {
        inside.current = true;
      }}
      className={cn(
        'pointer-events-auto flex animate-sheet-bottom flex-col gap-1.5 rounded-panel border border-line bg-glass-strong p-2 text-fg shadow-sheet',
        className,
      )}
    >
      <AffinityHead points={progress.affinityPoints} now={now} />
      {grumpy && (
        <p role="note" className="px-1 text-caption font-semibold text-danger">
          오늘 이장님 기분이 안 좋아 보인다… 맨팔로 만지면 물릴지도
        </p>
      )}
      <div className="flex items-center gap-1">
        {/* 오른쪽 끝을 흐리게 해 더 있다는 단서를 준다. 끝까지 밀면 여백이 흐림 자리로 들어와 마지막 항목은 선명하다 */}
        <ul
          ref={rowRef}
          className="relative flex min-w-0 flex-1 touch-pan-x gap-2 overflow-x-auto overscroll-contain pr-6 [mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent)]"
        >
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
                {item.note ? (
                  <span className="text-caption font-medium opacity-80">{item.note}</span>
                ) : (
                  item.gain > 0 && (
                    <span className="text-caption font-medium text-accent">
                      친밀도 +{item.gain}
                    </span>
                  )
                )}
              </GameButton>
            </li>
          ))}
          {showLocked &&
            locked.map((item, i) => (
              <li
                key={`locked-${item.id}-${i}`}
                data-locked-first={i === 0 ? '' : undefined}
                className="shrink-0"
              >
                <button
                  type="button"
                  disabled
                  aria-label={nameOf(item)}
                  className="flex h-11 items-center gap-1.5 rounded-ui border border-line px-3 text-caption font-medium text-fg-dim"
                >
                  <Lock aria-hidden className="size-3.5 shrink-0" />
                  <span className="flex flex-col items-start leading-tight break-keep">
                    <span className="text-body font-semibold">{item.label}</span>
                    {item.note && <span>{item.note}</span>}
                  </span>
                </button>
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
            {showLocked ? '접기' : '더 보기'}
          </GameButton>
        )}
        <IconButton label="메뉴 닫기" variant="ghost" onClick={closeCatMenu}>
          <X />
        </IconButton>
      </div>
    </section>
  );
}
