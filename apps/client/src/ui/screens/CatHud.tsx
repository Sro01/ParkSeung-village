import { useEffect } from 'react';
import { finishPatMash, takeCatToasts, useCatStore } from '@/store/cat';
import { useSnowStore } from '@/store/snow';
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
 * 위 가운데 두 번째 줄은 하나만 쓴다(연타 게이지 > 단계 상승 카드 > 배너). 메뉴는 왼쪽 가장자리부터 오른쪽 아래 행동 묶음 왼쪽까지 한 줄로 펼친 아래 스트립.
 */
export function CatHud() {
  const levelUp = useCatStore((s) => s.levelUp !== null);
  const mashing = useCatStore((s) => s.patMash !== null);
  return (
    <>
      {!mashing && levelUp && <AffinityToast className={SECOND_ROW} />}
      {!mashing && !levelUp && <ChaseBanner className={SECOND_ROW} />}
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
    // 위쪽은 씅코인 칩과 카드 자리라 아래 가운데에 띄운다. 조이스틱을 막지 않게 터치는 통과시킨다
    // 눈 놀이 맵에서는 그 자리까지 눈 버튼이 와서 왼쪽으로 비킨다
    const position = useSnowStore.getState().status ? 'bottom-left' : 'bottom-center';
    for (const { text, durationMs } of takeCatToasts()) {
      toast(text, {
        position,
        style: { pointerEvents: 'none' },
        ...(durationMs && { duration: durationMs }),
      });
    }
  }, [count, mashing]);
  return null;
}
