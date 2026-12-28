import { X } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { isPortrait, useVisualViewportSize } from '@/platform/viewport';
import { useCatStore } from '@/store/cat';
import { useHomeStore } from '@/store/home';
import { useHouseStore } from '@/store/house';
import { hudBlockRef, useSandboxHud } from '@/store/hud';
import { usePrefsStore } from '@/store/prefs';
import { useRoomStore } from '@/store/room';
import { useSessionStore } from '@/store/session';
import { cn } from '@/ui/cn';
import { HINTS } from './hints';

export const HINT_MS = 6000;
/** 이만큼 보였으면 저절로 내려가도 읽은 것으로 친다 */
export const HINT_READ_MS = 2000;
const COUNT_MS = 250;
// 느린 폰은 마을에 들어온 직후 몇 초씩 멈춘다. 멈춘 화면은 읽지 못하므로 한 번에 이만큼까지만 센다
const STALL_MS = 500;

function markSeen(id: string): void {
  const { seenHints, set } = usePrefsStore.getState();
  if (!seenHints.includes(id)) set('seenHints', [...seenHints, id]);
}

function onVisibility(changed: () => void): () => void {
  document.addEventListener('visibilitychange', changed);
  return () => document.removeEventListener('visibilitychange', changed);
}

/** 화면이 가려졌거나 다른 할 일이 떠 있는 동안. 이때는 안내를 내리고 시간도 세지 않는다 */
function usePaused(): boolean {
  const portrait = isPortrait(useVisualViewportSize());
  const background = useSyncExternalStore(onVisibility, () => document.hidden);
  const settings = useSessionStore((s) => s.settingsOpen);
  const hud = useSandboxHud(
    (s) => s.scene !== 'ready' || s.travel !== null || s.menuOpen || s.villageOpen,
  );
  // 단계 상승 카드는 폭이 넓어 말풍선 자리까지 걸친다
  const cat = useCatStore((s) => s.menuOpen || s.patMash !== null || s.levelUp !== null);
  const house = useHouseStore((s) => s.listed !== null || s.confirm !== null);
  const offline = useRoomStore((s) => s.status !== 'connected');
  return portrait || background || settings || hud || cat || house || offline;
}

/**
 * 처음 겪는 순간 말풍선(왼쪽 위 칩 아래, 한 번에 하나).
 * 누르거나 6초가 지나면, 또는 2초 넘게 보인 뒤 내려가면 본 것으로 남는다.
 * 뜬 것은 그 순간이 지나도 닫힐 때까지 두고, 못 띄운 채 지나간 것은 남기지 않아 다음에 그 순간이 오면 뜬다.
 */
export function HintBubble() {
  const kind = useRoomStore((s) => s.kind);
  const map = useRoomStore((s) => s.mapId);
  const status = useCatStore((s) => s.status);
  const home = useHomeStore((s) => s.room?.mine ?? null);
  const sittable = useSandboxHud((s) => s.floats.some((f) => f.kind === 'sit' || f.kind === 'lie'));
  const seen = usePrefsStore((s) => s.seenHints);
  const paused = usePaused();
  const chatOpen = useSandboxHud((s) => s.chatOpen);
  const [shownId, setShownId] = useState<string | null>(null);

  const due =
    paused || !kind
      ? []
      : HINTS.filter((h) => !seen.includes(h.id) && h.when({ kind, map, status, home, sittable }));
  const held = shownId !== null && !seen.includes(shownId) ? shownId : null;
  const nextId = paused ? null : (due.find((h) => h.urgent)?.id ?? held ?? due[0]?.id ?? null);
  if (nextId !== shownId) setShownId(nextId);

  useEffect(() => {
    if (nextId === null) return;
    let last = Date.now();
    let shownMs = 0;
    const count = () => {
      const now = Date.now();
      shownMs += Math.min(now - last, STALL_MS);
      last = now;
    };
    const t = setInterval(() => {
      count();
      if (shownMs >= HINT_MS) markSeen(nextId);
    }, COUNT_MS);
    return () => {
      clearInterval(t);
      count();
      // 안내가 권한 버튼을 바로 누르는 사람에게 갈 때마다 다시 뜨지 않게
      if (shownMs >= HINT_READ_MS) markSeen(nextId);
    };
  }, [nextId]);

  const hint = HINTS.find((h) => h.id === nextId);
  if (!hint) return null;
  return (
    // 쫓김 배너(아래 끝 110px)보다 아래에서 시작하고, 화면 가운데 주민(반폭 40px)의 왼쪽에서 끝난다
    <div
      role="status"
      className={cn(
        'w-[min(300px,calc(var(--app-w,100vw)/2-var(--safe-left)-var(--edge)-48px))]',
        // 채팅을 펴 두면 그 아래 빈 자리로 내려간다
        chatOpen ? 'absolute bottom-0 left-0' : 'mt-6',
      )}
    >
      <button
        key={hint.id}
        ref={hudBlockRef}
        type="button"
        data-ui
        onClick={() => markSeen(hint.id)}
        className={cn(
          'focus-ring pointer-events-auto flex min-h-11 w-full animate-fade-in cursor-pointer items-center gap-2',
          'rounded-ui border border-accent/60 bg-glass-strong px-3 py-2 text-left text-body font-semibold break-keep text-fg shadow-sheet',
        )}
      >
        <span className="min-w-0 flex-1">{hint.text}</span>
        <X aria-hidden className="size-4 shrink-0 text-fg-dim" />
      </button>
    </div>
  );
}
