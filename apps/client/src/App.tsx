import { MINIGAME_IDS, type MinigameId } from '@psv/shared';
import { Settings as SettingsIcon, Smartphone, Trophy } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { playBgm } from '@/audio/audio';
import { requestLandscapeFullscreen } from '@/platform/fullscreen';
import { installMobileGuards } from '@/platform/mobileGuards';
import { PwaHint } from '@/platform/PwaHint';
import { isPortrait, useVisualViewportSize } from '@/platform/viewport';
import { startProgressSync, useProgressStore } from '@/store/progress';
import { useSessionStore } from '@/store/session';
import { cn } from '@/ui/cn';
import { GameButton } from '@/ui/components/GameButton';
import { GameCanvas } from '@/ui/components/GameCanvas';
import { Panel } from '@/ui/components/Panel';
import { GameToaster } from '@/ui/components/Toast';
import { MinigameHud } from '@/ui/screens/MinigameHud';
import { MinigameResult } from '@/ui/screens/MinigameResult';
import { Onboarding } from '@/ui/screens/Onboarding';
import { Rankings } from '@/ui/screens/Rankings';
import { Settings } from '@/ui/screens/Settings';

export function App() {
  const rootRef = useRef<HTMLDivElement>(null);
  const size = useVisualViewportSize();
  const screen = useSessionStore((s) => s.screen);
  useDevMinigameLink();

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
        <GameCanvas inputTarget={rootRef} />
        {/* 3D 화면에서는 빈 곳의 터치가 캔버스로 가도록 화면 자리는 터치를 받지 않고 버튼 묶음만 받는다 */}
        <main
          className={cn(
            'safe-top safe-right safe-bottom safe-left absolute inset-0',
            screen === 'minigame' && 'pointer-events-none',
          )}
        >
          {screen === 'onboarding' && <Onboarding />}
          {screen === 'lobby' && <LobbyPlaceholder />}
          {screen === 'minigame' && <MinigameHud />}
          {screen === 'minigameResult' && <MinigameResult />}
          {screen === 'rankings' && <Rankings />}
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

let devLinkUsed = false;

/** 개발 서버에서 `?minigame=<id>`로 열면 온보딩이 끝난 뒤 곧바로 그 미니게임을 시작한다(운영 빌드는 무시) */
function useDevMinigameLink() {
  const hasProgress = useProgressStore((s) => s.progress !== null);
  useEffect(() => {
    if (!import.meta.env.DEV || devLinkUsed || !hasProgress) return;
    const id = new URLSearchParams(window.location.search).get('minigame');
    if (!id || !(MINIGAME_IDS as readonly string[]).includes(id)) return;
    devLinkUsed = true;
    useSessionStore.getState().startMinigame(id as MinigameId);
  }, [hasProgress]);
}

function LobbyPlaceholder() {
  const nickname = useProgressStore((s) => s.progress?.nickname);
  const openSettings = useSessionStore((s) => s.setSettingsOpen);
  const openRankings = useSessionStore((s) => s.openRankings);
  return (
    <div className="flex h-full items-center justify-center p-4">
      <Panel title="박승마을" className="w-80 items-center">
        <p className="text-xl font-extrabold">{nickname}님, 어서 와요!</p>
        <GameButton variant="secondary" onClick={() => openSettings(true)}>
          <SettingsIcon aria-hidden />
          설정
        </GameButton>
        <GameButton variant="secondary" onClick={openRankings}>
          <Trophy aria-hidden />
          랭킹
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
