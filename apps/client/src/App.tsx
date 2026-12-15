import { Settings as SettingsIcon, Smartphone } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { playBgm } from '@/audio/audio';
import { requestLandscapeFullscreen } from '@/platform/fullscreen';
import { installMobileGuards } from '@/platform/mobileGuards';
import { PwaHint } from '@/platform/PwaHint';
import { isPortrait, useVisualViewportSize } from '@/platform/viewport';
import { startProgressSync, useProgressStore } from '@/store/progress';
import { useSessionStore } from '@/store/session';
import { GameButton } from '@/ui/components/GameButton';
import { Panel } from '@/ui/components/Panel';
import { GameToaster } from '@/ui/components/Toast';
import { Onboarding } from '@/ui/screens/Onboarding';
import { Settings } from '@/ui/screens/Settings';

export function App() {
  const rootRef = useRef<HTMLDivElement>(null);
  const size = useVisualViewportSize();
  const screen = useSessionStore((s) => s.screen);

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

  useEffect(() => {
    // 첫 입력 전에는 오디오 모듈이 기억만 해 두었다가 첫 탭에 튼다
    playBgm();
    return startProgressSync();
  }, []);

  return (
    <>
      <div ref={rootRef} className="app-root bg-sky">
        <div
          aria-hidden
          className="absolute inset-x-0 bottom-0 h-[22%] border-t-4 border-ink bg-grass"
        />
        <main className="safe-top safe-right safe-bottom safe-left absolute inset-0">
          {screen === 'onboarding' && <Onboarding />}
          {screen === 'lobby' && <LobbyPlaceholder />}
        </main>
        <Settings />
        {isPortrait(size) && <RotateNotice />}
        <PwaHint />
      </div>
      {/* 고정 위치 루트가 쌓임 맥락을 만들어 그 안의 토스트는 대화상자 덮개 밑에 깔리므로 body로 뺀다 */}
      {createPortal(<GameToaster />, document.body)}
    </>
  );
}

function LobbyPlaceholder() {
  const nickname = useProgressStore((s) => s.progress?.nickname);
  const openSettings = useSessionStore((s) => s.setSettingsOpen);
  return (
    <div className="flex h-full items-center justify-center p-4">
      <Panel title="박승마을" className="w-80 items-center">
        <p className="text-xl font-extrabold">{nickname}님, 어서 와요!</p>
        <GameButton variant="secondary" onClick={() => openSettings(true)}>
          <SettingsIcon aria-hidden />
          설정
        </GameButton>
      </Panel>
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
