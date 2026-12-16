import { useEffect } from 'react';
import { useSandboxHud } from '@/store/hud';
import { finishPatMash, takeCatToasts, useCatStore } from '@/store/cat';
import { toast } from '@/ui/components/Toast';
import { AffinityToast, GainPop } from './AffinityToast';
import { ChaseBanner } from './ChaseBanner';
import { InteractionMenu } from './InteractionMenu';
import { PatMash } from './PatMash';

const SECOND_ROW = 'absolute top-[calc(var(--edge)+52px)] left-1/2 -translate-x-1/2';

const PAT_TITLES = {
  pat: '궁디팡팡!',
  bugeo: '이제 궁디팡팡!',
  chase: '달래 드리자! 궁디팡팡!',
} as const;

/**
 * 샌드박스 HUD 위의 씅질이 부분(배너·메뉴·연타·단계 상승·안내). 값은 모두 `@/store/cat`에서 읽는다.
 * 위 가운데 두 번째 줄은 하나만 쓴다(단계 상승 카드가 뜨는 동안은 배너를 내린다). 메뉴는 왼쪽 가장자리부터 오른쪽 아래 행동 묶음 왼쪽까지 한 줄로 펼친 아래 스트립.
 */
export function CatHud() {
  const levelUp = useCatStore((s) => s.levelUp !== null);
  const menuOpen = useCatStore((s) => s.menuOpen);
  // 패널 둘이 겹치지 않게: 씅질이 메뉴가 열리면 채팅을 접는다
  useEffect(() => {
    if (menuOpen) useSandboxHud.getState().setChatOpen(false);
  }, [menuOpen]);
  return (
    <>
      {levelUp ? (
        <AffinityToast className={SECOND_ROW} />
      ) : (
        <ChaseBanner className={SECOND_ROW} />
      )}
      <GainPop className="absolute top-[38%] left-1/2 -translate-x-1/2" />
      <InteractionMenu className="absolute right-[calc(var(--safe-right)+var(--edge)+var(--cluster-w))] bottom-[calc(var(--safe-bottom)+var(--edge))] left-[calc(var(--safe-left)+var(--edge))]" />
      <PatMashSlot />
      <CatToasts />
    </>
  );
}

function PatMashSlot() {
  const patMash = useCatStore((s) => s.patMash);
  if (!patMash) return null;
  return (
    <PatMash
      key={patMash.key}
      title={PAT_TITLES[patMash.reason]}
      onSuccess={(r) => finishPatMash(r, true)}
      onFail={(r) => finishPatMash(r, false)}
    />
  );
}

/** 저장소에 쌓인 짧은 안내를 토스트로 띄운다 */
function CatToasts() {
  const count = useCatStore((s) => s.toasts.length);
  const mashing = useCatStore((s) => s.patMash !== null);
  // 연타 중에는 띄우지 않고 끝난 뒤에 보여 준다
  useEffect(() => {
    if (count === 0 || mashing) return;
    for (const t of takeCatToasts()) toast(t.text);
  }, [count, mashing]);
  return null;
}
