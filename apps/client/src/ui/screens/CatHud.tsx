import { useEffect } from 'react';
import { finishPatMash, takeCatToasts, useCatStore } from '@/store/cat';
import { toast } from '@/ui/components/Toast';
import { AffinityToast, GainPop } from './AffinityToast';
import { ChaseBanner } from './ChaseBanner';
import { InteractionMenu } from './InteractionMenu';
import { PatMash } from './PatMash';

const PAT_TITLES = {
  pat: '궁디팡팡!',
  bugeo: '이제 궁디팡팡!',
  chase: '달래 드리자! 궁디팡팡!',
} as const;

/**
 * 샌드박스 HUD 위의 씅질이 부분(배너·메뉴·연타·단계 상승·안내). 값은 모두 `@/store/cat`에서 읽는다.
 * 메뉴는 오른쪽 아래 보조 버튼 줄(버튼 5개, 약 360px)을 피해 그 왼쪽에 둔다.
 */
export function CatHud() {
  return (
    <>
      <ChaseBanner className="absolute top-14 left-1/2 -translate-x-1/2" />
      <GainPop className="absolute top-[38%] left-1/2 -translate-x-1/2" />
      <InteractionMenu className="absolute top-14 right-[372px] bottom-2 w-[360px] max-w-[calc(100%-384px)]" />
      <AffinityToast className="absolute top-14 left-1/2 z-10 -translate-x-1/2" />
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
  useEffect(() => {
    if (count === 0) return;
    for (const t of takeCatToasts()) toast(t.text);
  }, [count]);
  return null;
}
