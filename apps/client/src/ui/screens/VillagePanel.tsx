import { VILLAGE_DECORATIONS, VILLAGE_REVEAL_PLAYS } from '@psv/shared';
import { useEffect } from 'react';
import { useCatStore } from '@/store/cat';
import { hudBlockRef, useSandboxHud } from '@/store/hud';
import { useRoomStore, leaveRoom } from '@/store/room';
import { cn } from '@/ui/cn';
import { HUD_CHIP } from '@/ui/components/HudChip';
import { Sheet, SheetContent, SheetTrigger } from '@/ui/components/Sheet';

const TOTAL = VILLAGE_REVEAL_PLAYS;
// 보이는 칩 높이는 32px이고 눌리는 영역만 아래로 44px까지 넓힌다(위 메뉴 버튼과 겹치지 않게)
const CHIP_BUTTON = cn(
  HUD_CHIP,
  "pointer-events-auto relative active:bg-glass-strong aria-expanded:bg-glass-strong after:absolute after:inset-x-0 after:top-0 after:-bottom-3 after:content-['']",
);

/** 마을 발전도 패널: 생긴 장식 이름, 남은 칸은 "?". 열리는 일은 밝히지 않는다 */
export function VillagePanel() {
  const count = useRoomStore((s) => s.decorationCount);
  const revealed = useRoomStore((s) => s.revealed);
  const shown = Math.min(count, TOTAL);
  return (
    <SheetContent title="우리 마을">
      <p className="px-2 pb-1 text-caption break-keep text-fg-dim">
        미니게임 한 판마다 마을에 장식이 하나씩 생겨요
      </p>
      <ol
        aria-label="마을 장식"
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2 pb-1"
      >
        {VILLAGE_DECORATIONS.map((deco, i) => {
          const made = i < shown;
          return (
            <li
              key={deco.id}
              className={cn(
                'rounded-ui border px-2 py-1 text-caption',
                made ? 'border-line font-semibold text-fg' : 'border-line/50 text-fg-dim',
              )}
            >
              {made ? deco.name : '?'}
            </li>
          );
        })}
      </ol>
      <p className="px-2 pb-1 text-caption font-semibold break-keep text-fg">
        {revealed ? '마을이 모두 꾸며졌어요' : `${TOTAL}판이 되면…?`}
      </p>
    </SheetContent>
  );
}

/**
 * 왼쪽 위 칩. 친구 마을은 발전도(누르면 패널), 공개 채널은 친구 마을 안내(누르면 로비).
 * 장식 수만 구독한다(프레임 값이 아니다)
 */
export function VillageChip() {
  const kind = useRoomStore((s) => s.kind);
  const count = useRoomStore((s) => s.decorationCount);
  const revealed = useRoomStore((s) => s.revealed);
  const open = useSandboxHud((s) => s.villageOpen);
  const setOpen = useSandboxHud((s) => s.setVillageOpen);
  // 위 가운데 배너·카드(CatHud의 SECOND_ROW)가 같은 줄에 뜬다. 좁은 화면에서는 겹쳐서 그동안 칩을 내린다
  const bannered = useCatStore(
    (s) => s.levelUp !== null || s.chasedSince !== null || s.status.demandedMe,
  );
  const chip = cn(CHIP_BUTTON, bannered && '@max-[740px]:invisible');
  // 패널을 연 채 화면이 바뀌면 열림 값이 남아 처음 안내가 계속 막힌다
  useEffect(() => () => setOpen(false), [setOpen]);
  if (kind === 'public') {
    return (
      <button
        type="button"
        data-ui
        ref={hudBlockRef}
        className={chip}
        onClick={() => void leaveRoom()}
      >
        친구 마을을 만들면 처음부터 직접 꾸밀 수 있어요
      </button>
    );
  }
  if (kind !== 'friend') return null;
  const shown = Math.min(count, TOTAL);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button
          type="button"
          data-ui
          ref={hudBlockRef}
          aria-label={revealed ? '우리 마을 완성' : `우리 마을 발전도 ${shown}/${TOTAL}`}
          className={chip}
        >
          {revealed
            ? '🏘 우리 마을 완성'
            : `🏘 우리 마을 ${'■'.repeat(shown)}${'□'.repeat(TOTAL - shown)} ${shown}/${TOTAL}`}
        </button>
      </SheetTrigger>
      <VillagePanel />
    </Sheet>
  );
}
