import { MINIGAME_IDS, type MinigameId } from '@psv/shared';
import { Smartphone } from 'lucide-react';
import { lazy, Suspense, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { MAP_BGM, playBgm } from '@/audio/audio';
import { requestLandscapeFullscreen } from '@/platform/fullscreen';
import { installMobileGuards } from '@/platform/mobileGuards';
import { PwaHint } from '@/platform/PwaHint';
import { StaleBuildNotice } from '@/platform/StaleBuildNotice';
import { isPortrait, useVisualViewportSize } from '@/platform/viewport';
import { setCloneEntry } from '@/store/cat';
import { cloneViewOf, enterClone, resumeClone, useCloneStore } from '@/store/clone';
import { startProgressSync, useProgressStore } from '@/store/progress';
import { resumeRoom } from '@/store/room';
import { useSessionStore } from '@/store/session';
import { cn } from '@/ui/cn';
import { GameCanvas } from '@/ui/components/GameCanvas';
import { GameToaster } from '@/ui/components/Toast';
import { CloneBoundary } from '@/ui/screens/clone/CloneBoundary';
import { Collection } from '@/ui/screens/Collection';
import { Lobby } from '@/ui/screens/Lobby';
import { MinigameHud } from '@/ui/screens/MinigameHud';
import { MinigameResult } from '@/ui/screens/MinigameResult';
import { Onboarding } from '@/ui/screens/Onboarding';
import { Rankings } from '@/ui/screens/Rankings';
import { SandboxHud } from '@/ui/screens/SandboxHud';
import { Settings } from '@/ui/screens/Settings';
import { Wardrobe } from '@/ui/screens/Wardrobe';

// 게임 화면은 첫 화면 JS에 넣지 않는다
const CloneLobby = lazy(() =>
  import('@/ui/screens/clone/Lobby').then((m) => ({ default: m.CloneLobby })),
);
const CloneHud = lazy(() =>
  import('@/ui/screens/clone/Hud').then((m) => ({ default: m.CloneHud })),
);
const CloneResultCard = lazy(() =>
  import('@/ui/screens/clone/Result').then((m) => ({ default: m.CloneResultCard })),
);

// 개발 모드에서만 불러오는 조정 창(F9). 배포 빌드에는 들어가지 않는다
const DevTuningPanel = import.meta.env.DEV
  ? lazy(() => import('@/ui/components/DevTuningPanel'))
  : null;

export function App() {
  const rootRef = useRef<HTMLDivElement>(null);
  const size = useVisualViewportSize();
  const screen = useSessionStore((s) => s.screen);
  const ready = useProgressStore((s) => s.ready);
  const inMinigame = screen === 'minigame' || screen === 'minigameResult';
  const mapId = useSessionStore((s) => s.room?.mapId);
  const bgm = (!inMinigame && mapId && MAP_BGM[mapId]) || 'village';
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
    document.addEventListener('pointerup', onFirstTap, { once: true });
    return () => {
      removeGuards();
      document.removeEventListener('pointerup', onFirstTap);
    };
  }, []);

  useEffect(() => {
    // 첫 입력 전에는 오디오 모듈이 기억만 해 두었다가 첫 탭에 튼다
    playBgm(bgm);
  }, [bgm]);

  useEffect(() => setCloneEntry((code) => void enterClone(code)), []);

  useEffect(() => startProgressSync(), []);

  useEffect(() => {
    // 새로고침 직전 20초 안에 방에 있었으면 같은 자리로 돌아간다(게임 방이 먼저)
    if (ready && !resumeClone()) resumeRoom();
  }, [ready]);

  return (
    <>
      <div ref={rootRef} className="app-root bg-panel">
        {/* 3D가 없는 화면(온보딩·로비 등)의 바탕. 어두운 남색 그라데이션 위에 옅은 블록 무늬 */}
        <div aria-hidden className="absolute inset-0 bg-linear-to-b from-panel-hover to-panel" />
        <div
          aria-hidden
          className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_0%,rgb(90_120_210/.32),transparent_65%)]"
        />
        <div
          aria-hidden
          className="absolute inset-0 bg-[repeating-conic-gradient(rgb(255_255_255/.022)_0_25%,transparent_0_50%)] bg-size-[56px_56px]"
        />
        <GameCanvas inputTarget={rootRef} />
        {/* 3D 화면에서는 빈 곳의 터치가 캔버스로 가도록 화면 자리는 터치를 받지 않고 버튼 묶음만 받는다 */}
        <main
          className={cn(
            'safe-top safe-right safe-bottom safe-left absolute inset-0',
            // 게임의 대기실·결과는 스스로 터치를 받는다
            (screen === 'minigame' || screen === 'sandbox' || screen === 'clone') &&
              'pointer-events-none',
          )}
        >
          {!ready && (
            <p
              role="status"
              className="flex h-full items-center justify-center text-body font-medium text-fg-dim"
            >
              최신 기록을 불러오는 중…
            </p>
          )}
          {screen === 'onboarding' && <Onboarding />}
          {ready && screen === 'lobby' && <Lobby />}
          {screen === 'sandbox' && <SandboxHud />}
          {screen === 'minigame' && <MinigameHud />}
          {screen === 'minigameResult' && <MinigameResult />}
          {screen === 'rankings' && <Rankings />}
          {screen === 'wardrobe' && <Wardrobe />}
          {screen === 'collection' && <Collection />}
          {screen === 'clone' && <CloneScreen />}
        </main>
        <Settings />
        <PwaHint />
        {DevTuningPanel && (
          <Suspense fallback={null}>
            <DevTuningPanel />
          </Suspense>
        )}
      </div>
      {/* 고정 위치 루트가 쌓임 맥락을 만들어 그 안에 두면 body에 붙는 시트·대화상자 밑에 깔리므로 body로 뺀다 */}
      {createPortal(
        <>
          {isPortrait(size) && <RotateNotice />}
          <StaleBuildNotice />
          <GameToaster />
        </>,
        document.body,
      )}
    </>
  );
}

function CloneScreen() {
  const view = useCloneStore(cloneViewOf);
  return (
    <CloneBoundary key={view}>
      <Suspense
        fallback={
          <p
            role="status"
            className="flex h-full items-center justify-center text-body font-medium text-fg-dim"
          >
            불러오는 중…
          </p>
        }
      >
        {view === 'lobby' && <CloneLobby />}
        {view === 'game' && <CloneHud />}
        {view === 'result' && <CloneResultCard />}
      </Suspense>
    </CloneBoundary>
  );
}

let devLinkUsed = false;

/** 개발 서버에서 `?minigame=<id>`로 열면 온보딩이 끝난 뒤 곧바로 그 미니게임을 시작한다(운영 빌드는 무시) */
function useDevMinigameLink() {
  const hasProgress = useProgressStore((s) => s.ready && s.progress !== null);
  useEffect(() => {
    if (!import.meta.env.DEV || devLinkUsed || !hasProgress) return;
    const id = new URLSearchParams(window.location.search).get('minigame');
    if (!id || !(MINIGAME_IDS as readonly string[]).includes(id)) return;
    devLinkUsed = true;
    useSessionStore.getState().startMinigame(id as MinigameId);
  }, [hasProgress]);
}

function RotateNotice() {
  return (
    <div className="pointer-events-auto safe-top safe-right safe-bottom safe-left fixed inset-0 z-(--z-rotate) flex flex-col items-center justify-center gap-3 bg-panel text-fg">
      <div className="flex size-20 items-center justify-center rounded-panel border border-line bg-panel-item">
        <Smartphone className="size-10 rotate-90" aria-hidden />
      </div>
      <p className="text-title font-extrabold">가로로 돌려 주세요</p>
      <p className="text-body font-medium text-fg-dim">박승마을은 가로 화면에서 즐겨요</p>
    </div>
  );
}
