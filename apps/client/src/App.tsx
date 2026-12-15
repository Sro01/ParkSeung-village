import { Smartphone } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { requestLandscapeFullscreen } from '@/platform/fullscreen';
import { installMobileGuards } from '@/platform/mobileGuards';
import { PwaHint } from '@/platform/PwaHint';
import { isPortrait, useVisualViewportSize } from '@/platform/viewport';
import { GameButton } from '@/ui/components/GameButton';
import { GameToaster, toast } from '@/ui/components/Toast';

export function App() {
  const rootRef = useRef<HTMLDivElement>(null);
  const size = useVisualViewportSize();

  // 포털로 body에 붙는 대화상자도 같은 크기를 쓰도록 문서 루트에 변수로 둔다
  useLayoutEffect(() => {
    const style = document.documentElement.style;
    style.setProperty('--app-w', `${size.width}px`);
    style.setProperty('--app-h', `${size.height}px`);
  }, [size]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const removeGuards = installMobileGuards(root);
    // 전체화면 요청은 사용자 활성화가 필요하고 터치에서는 pointerup이 그 시점이다
    const onFirstTap = () => void requestLandscapeFullscreen();
    root.addEventListener('pointerup', onFirstTap, { once: true });
    return () => {
      removeGuards();
      root.removeEventListener('pointerup', onFirstTap);
    };
  }, []);

  return (
    <div ref={rootRef} className="app-root bg-sky">
      <div
        aria-hidden
        className="absolute inset-x-0 bottom-0 h-[22%] border-t-4 border-ink bg-grass"
      />
      <main className="safe-top safe-right safe-bottom safe-left absolute inset-0">
        <TitleScreen />
      </main>
      {isPortrait(size) && <RotateNotice />}
      <PwaHint />
      <GameToaster />
    </div>
  );
}

function TitleScreen() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-6 p-4">
      <div className="flex flex-col items-center gap-3">
        <h1 className="text-outline text-7xl font-black tracking-tight text-white">박승마을</h1>
        <p className="rounded-game border-3 border-ink bg-royal px-4 py-1 text-lg font-extrabold text-white text-shadow-game">
          박씅질 이장님이 기다리고 있어요
        </p>
      </div>
      <GameButton size="lg" onClick={() => toast('씅질이가 마을 입구에서 기다려요!')}>
        시작하기
      </GameButton>
    </div>
  );
}

function RotateNotice() {
  return (
    <div className="safe-top safe-right safe-bottom safe-left fixed inset-0 z-[60] flex flex-col items-center justify-center gap-4 bg-royal text-white">
      <Smartphone className="size-16 rotate-90" strokeWidth={2.5} />
      <p className="text-outline text-3xl font-black">가로로 돌려 주세요</p>
    </div>
  );
}
