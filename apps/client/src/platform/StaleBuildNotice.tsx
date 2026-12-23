import { RefreshCw } from 'lucide-react';
import { useEffect } from 'react';
import { GameButton } from '@/ui/components/GameButton';
import { useStaleBuild, watchStaleBuild } from './staleBuild';

/** 옛 배포를 돌리던 탭이 조각 파일을 못 받았을 때 화면 전체를 덮는 새로고침 안내 */
export function StaleBuildNotice() {
  const stale = useStaleBuild((s) => s.stale);
  useEffect(() => watchStaleBuild(), []);
  if (!stale) return null;
  return (
    <div
      role="alertdialog"
      aria-labelledby="stale-build-title"
      className="pointer-events-auto safe-top safe-right safe-bottom safe-left fixed inset-0 z-(--z-rotate) flex flex-col items-center justify-center gap-3 bg-panel/95 text-fg"
    >
      <p id="stale-build-title" className="text-title font-extrabold">
        새 버전이 나왔어요
      </p>
      <p className="text-body font-medium text-fg-dim">새로고침하면 이어서 할 수 있어요</p>
      <GameButton size="lg" onClick={() => window.location.reload()}>
        <RefreshCw aria-hidden />
        새로고침
      </GameButton>
    </div>
  );
}
