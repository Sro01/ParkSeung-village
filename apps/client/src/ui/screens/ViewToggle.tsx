import { SwitchCamera } from 'lucide-react';
import { hudBlockRef } from '@/store/hud';
import { toggleView, usePrefsStore } from '@/store/prefs';
import { IconButton } from '@/ui/components/IconButton';
import { KeyHint } from '@/ui/components/KeyHint';

/** 미니맵(마이룸에서는 집 버튼) 아래의 시점 버튼. 캡처 버튼의 한 칸 왼쪽이고, 미니맵을 펼쳐도 제자리에서 그 위에 남는다 */
export function ViewToggle() {
  const first = usePrefsStore((s) => s.firstPerson);
  return (
    <IconButton
      label={first ? '3인칭으로 보기' : '1인칭으로 보기'}
      ref={hudBlockRef}
      data-ui
      onClick={toggleView}
      className="pointer-events-auto absolute top-[calc(var(--edge)+var(--view-top))] right-[calc(var(--view-right)+var(--touch)+var(--view-gap))] flex-col gap-0.5 bg-glass-strong [&_svg]:size-4.5"
    >
      <SwitchCamera aria-hidden />
      <span aria-hidden className="text-caption leading-none font-extrabold">
        {first ? '1인칭' : '3인칭'}
      </span>
      <KeyHint>V</KeyHint>
    </IconButton>
  );
}
