import { BUGEO_PRICE } from '@psv/game-core';
import {
  INTERACTIONS,
  type InteractionDef,
  type InteractionId,
  type PlayerProgress,
} from '@psv/shared';
import {
  Armchair,
  ArrowDownToLine,
  Candy,
  Crown,
  Fish,
  Footprints,
  Hand,
  HandHeart,
  Heart,
  HeartHandshake,
  Lock,
  Moon,
  PawPrint,
  Smile,
  Waves,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { chooseInteraction, closeCatMenu, useCatStore } from '@/store/cat';
import { interactionMenu, ITEM_NAMES, type MenuItem } from '@/store/catFlow';
import { useHomeStore } from '@/store/home';
import { useProgressStore } from '@/store/progress';
import { cn } from '@/ui/cn';
import { IconButton } from '@/ui/components/IconButton';
import { AffinityBar } from './AffinityBar';
import { AffinityPanel } from './AffinityPanel';

const ALL_DEFS: readonly InteractionDef[] = Object.values(INTERACTIONS);
const ICONS: Readonly<Record<InteractionId, LucideIcon>> = {
  giveBugeo: Fish,
  pat: Hand,
  giveChuru: Candy,
  petHead: HandHeart,
  scratchChin: Smile,
  rubLegs: Footprints,
  walk: PawPrint,
  scratchBack: Waves,
  hold: HeartHandshake,
  scratchCrown: Crown,
  lapSit: Armchair,
  napTogether: Moon,
};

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

/** 화면에는 짧게 쓴 것까지 모두 풀어 쓴 이름 */
function nameOf(item: MenuItem): string {
  const details = [
    item.needsItem && item.count ? `${ITEM_NAMES[item.needsItem]} ${item.count}개` : null,
    item.note,
    item.gain > 0 ? `친밀도 +${item.gain}` : null,
  ].filter(Boolean);
  return details.length > 0 ? `${item.label} (${details.join(', ')})` : item.label;
}

function whyBlocked({ label, locked, minLevel, note }: MenuItem): string | null {
  if (!note) return null;
  return `${label} · ${locked ? `${minLevel}단계 ${note} 할 수 있어요` : note}`;
}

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
        className="focus-ring relative min-w-0 flex-1 cursor-pointer rounded-ui px-1 py-0.5 text-left before:absolute before:-inset-y-1.5 before:inset-x-0 before:content-['']"
      >
        <AffinityBar points={points} />
      </button>
      <AffinityPanel open={panelOpen} onOpenChange={setPanelOpen} now={now} />
    </>
  );
}

/** 칸의 셋째 줄: 받으면 오르는 친밀도, 오늘 더 못 오르면 "내일", 잠겼으면 열리는 단계 */
function CellNote({ item }: { item: MenuItem }) {
  if (item.locked)
    return (
      <>
        <Lock className="size-2.5" />
        {item.minLevel}단계
      </>
    );
  return (
    <>
      {(item.gain > 0 || item.spent) && <Heart className="size-2.5 fill-current" />}
      {item.gain > 0 ? `+${item.gain}` : item.spent && '내일'}
      {item.buys && <span>🪙{BUGEO_PRICE}</span>}
    </>
  );
}

const hasNote = (item: MenuItem) => item.locked || item.gain > 0 || item.spent || item.buys;

/** noted = 셋째 줄을 두는지. 마이룸처럼 어느 칸에도 쓸 말이 없으면 줄째 뺀다 */
function MenuCell({
  item,
  noted,
  onBlocked,
}: {
  item: MenuItem;
  noted: boolean;
  onBlocked: () => void;
}) {
  const ending = item.kind === 'end';
  const Icon = ending ? ArrowDownToLine : ICONS[item.id];
  return (
    <button
      type="button"
      aria-label={nameOf(item)}
      // 막힌 칸도 누르면 까닭을 알려야 해 disabled로 막지 않는다
      aria-disabled={!item.enabled}
      onClick={() => (item.enabled ? chooseInteraction(item) : onBlocked())}
      className={cn(
        'press focus-ring flex w-full cursor-pointer flex-col items-center justify-center rounded-ui text-caption whitespace-nowrap aria-disabled:text-fg-mute',
        noted ? 'h-16' : 'h-12',
        ending ? 'bg-fg/10 text-accent' : 'text-fg hover:bg-fg/10',
      )}
    >
      <Icon aria-hidden className="mb-0.5 size-5 shrink-0" />
      <span aria-hidden className="font-bold">
        {item.shortLabel}
        {item.needsItem && ` ${item.count ?? 0}`}
      </span>
      {noted && (
        <span
          aria-hidden
          className={cn(
            'flex h-4 items-center gap-0.5 font-medium tabular-nums',
            item.enabled && (item.gain > 0 ? 'text-accent' : 'text-fg-dim'),
          )}
        >
          <CellNote item={item} />
        </span>
      )}
    </button>
  );
}

/**
 * 씅질이 메뉴: 화면 아래 한 줄. 상호작용 정의를 그대로 돌며 칸을 그린다(정의를 더하면 자동으로 나온다).
 * 메뉴 밖(3D 화면·다른 버튼)을 누르거나 닫기를 누르거나 칸을 고를 때까지 열려 있고, 밖을 누른 손짓은 그대로 이어진다.
 * 잠긴 것도 같은 줄에 흐리게 두고, 누르면 까닭을 메뉴 바로 위에 띄운다.
 */
export function InteractionMenu(props: MenuProps) {
  const open = useCatStore((s) => s.menuOpen);
  const progress = useProgressStore((s) => s.progress);
  // 닫히면 통째로 사라져 다시 열 때 친밀도 패널이나 까닭이 남아 있지 않다
  return open && progress ? <OpenMenu {...props} progress={progress} /> : null;
}

interface MenuProps {
  defs?: readonly InteractionDef[];
  now?: () => number;
  className?: string;
}

function OpenMenu({
  progress,
  defs = ALL_DEFS,
  now = Date.now,
  className,
}: MenuProps & { progress: PlayerProgress }) {
  const chased = useCatStore((s) => s.status.chased);
  const myExclusive = useCatStore((s) => s.status.exclusive);
  const grumpy = useCatStore((s) => s.status.mood === 'grumpy');
  const pending = useCatStore((s) => s.pending);
  const home = useHomeStore((s) => s.room !== null);
  const [blocked, setBlocked] = useState<string | null>(null);
  // 메뉴 안에서 시작한 눌림인지. 메뉴가 띄운 친밀도 패널(포털)의 눌림도 React 트리로는 여기로 올라온다
  const inside = useRef(false);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!inside.current) {
        ignoreClickElsewhere(e.target);
        closeCatMenu();
      }
      inside.current = false;
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, []);

  const items = interactionMenu(defs, {
    progress,
    nowMs: now(),
    chased,
    myExclusive,
    pending,
    home,
  });
  const noted = items.some(hasNote);
  return (
    <section
      data-ui
      role="dialog"
      aria-label="씅질이 메뉴"
      onPointerDown={() => {
        inside.current = true;
      }}
      className={cn(
        'pointer-events-auto flex animate-sheet-bottom flex-col gap-1 rounded-panel border border-line bg-glass-strong p-2 text-fg shadow-sheet',
        className,
      )}
    >
      {blocked && (
        <p
          role="status"
          className="pointer-events-none absolute bottom-full left-1/2 mb-2 w-max max-w-full -translate-x-1/2 rounded-ui bg-glass-strong px-3 py-1.5 text-center text-caption font-semibold break-keep"
        >
          {blocked}
        </p>
      )}
      {/* 아래로 넓힌 누름 영역이 칸과 겹치지 않게 띄운다 */}
      <div className="mb-1.5 flex items-center gap-1">
        <AffinityHead points={progress.affinityPoints} now={now} />
        {/* 눌림 영역은 44px로 두고 줄 높이는 한 줄로 */}
        <IconButton label="메뉴 닫기" variant="ghost" onClick={closeCatMenu} className="-my-2.5">
          <X />
        </IconButton>
      </div>
      {grumpy && (
        <p role="note" className="px-1 text-caption font-semibold text-danger">
          오늘 이장님 기분이 안 좋아 보인다… 맨팔로 만지면 물릴지도
        </p>
      )}
      <ul className="flex touch-pan-x overflow-x-auto overscroll-contain">
        {items.map((item, i) => (
          <li key={`${item.id}-${i}`} className="max-w-24 min-w-11 flex-1">
            <MenuCell item={item} noted={noted} onBlocked={() => setBlocked(whyBlocked(item))} />
          </li>
        ))}
      </ul>
    </section>
  );
}
