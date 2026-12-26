import { ChevronsUp } from 'lucide-react';
import { useRef } from 'react';
import { useCatStore, useFloatsCovered } from '@/store/cat';
import { pressJump } from '@/store/room';

/** 오른쪽 아래 행동 버튼 바로 위에 늘 있는 점프 버튼. 뛸 수 없는 때는 흐리고, 메뉴·시트가 덮으면 내린다 */
export function JumpButton() {
  const canJump = useCatStore((s) => s.status.canJump);
  const covered = useFloatsCovered();
  const held = useRef(false);
  if (covered) return null;
  const release = () => {
    held.current = false;
  };
  return (
    <button
      type="button"
      data-ui
      aria-label="점프"
      disabled={!canJump}
      // 손을 뗄 때가 아니라 닿는 순간 뛴다
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        held.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        pressJump();
      }}
      onPointerUp={release}
      onLostPointerCapture={release}
      // 키보드·보조 기술의 누름(detail 0)만 받는다. 조이스틱을 쥔 채 누르면 multiTouchTap이 누르는 중에 click을 대신 낸다
      onClick={(e) => {
        if (e.detail === 0 && !held.current) pressJump();
      }}
      className="press focus-ring pointer-events-auto absolute right-[calc(var(--edge)+(var(--action)-var(--jump))/2)] bottom-[calc(var(--edge)+var(--jump-lift))] flex size-(--jump) cursor-pointer flex-col items-center justify-center rounded-full border border-line-strong bg-glass-strong text-fg shadow-sheet disabled:cursor-not-allowed disabled:text-fg-mute"
    >
      <ChevronsUp aria-hidden className="size-6" />
      <span aria-hidden className="-mt-1 text-caption font-extrabold">
        점프
      </span>
      <kbd
        aria-hidden
        className="absolute -top-1 -left-3 hidden rounded-chip bg-panel px-1 text-center text-caption font-semibold text-fg [@media(pointer:fine)]:block"
      >
        Space
      </kbd>
    </button>
  );
}
