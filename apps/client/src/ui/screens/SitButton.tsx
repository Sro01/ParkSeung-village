import { PersonStanding, Sofa } from 'lucide-react';
import { pressSit, useCatStore, useFloatsCovered } from '@/store/cat';

/** 점프 버튼 왼쪽에 늘 있는 앉기 버튼. 서 있던 바닥에 앉고, 앉아 있으면 일어난다. 메뉴·시트가 덮으면 내린다 */
export function SitButton() {
  const seated = useCatStore((s) => s.status.seated);
  const canSit = useCatStore((s) => s.status.canSit);
  if (useFloatsCovered()) return null;
  const Icon = seated ? PersonStanding : Sofa;
  return (
    <button
      type="button"
      data-ui
      aria-label={seated ? '일어나기' : '바닥에 앉기'}
      disabled={!seated && !canSit}
      onClick={pressSit}
      className="press focus-ring pointer-events-auto absolute right-[calc(var(--edge)+var(--sit-right))] bottom-[calc(var(--edge)+var(--jump-lift))] flex size-(--jump) cursor-pointer flex-col items-center justify-center rounded-full border border-line-strong bg-glass-strong text-fg shadow-sheet disabled:cursor-not-allowed disabled:text-fg-mute"
    >
      <Icon aria-hidden className="size-6" />
      <span aria-hidden className="-mt-0.5 text-caption font-extrabold">
        {seated ? '일어나기' : '앉기'}
      </span>
      <kbd
        aria-hidden
        className="absolute -top-1 -left-1 hidden min-w-5 rounded-chip bg-panel px-1 text-center text-caption font-semibold text-fg [@media(pointer:fine)]:block"
      >
        C
      </kbd>
    </button>
  );
}
