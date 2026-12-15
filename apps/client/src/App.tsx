import { MAPS, MINIGAME_IDS, type MinigameId, type Vec2 } from '@psv/shared';
import { LogOut, Smartphone, Users } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { playBgm } from '@/audio/audio';
import { requestLandscapeFullscreen } from '@/platform/fullscreen';
import { installMobileGuards } from '@/platform/mobileGuards';
import { PwaHint } from '@/platform/PwaHint';
import { isPortrait, useVisualViewportSize } from '@/platform/viewport';
import { startProgressSync, useProgressStore } from '@/store/progress';
import { getRoomHandle, leaveRoom, resumeRoom, useRoomStore } from '@/store/room';
import { useSessionStore } from '@/store/session';
import { cn } from '@/ui/cn';
import { GameButton } from '@/ui/components/GameButton';
import { GameCanvas } from '@/ui/components/GameCanvas';
import { GameToaster } from '@/ui/components/Toast';
import { ChatPanel } from '@/ui/screens/ChatPanel';
import { Lobby } from '@/ui/screens/Lobby';
import { MinigameHud } from '@/ui/screens/MinigameHud';
import { MinigameResult } from '@/ui/screens/MinigameResult';
import { Minimap, type MinimapHandle } from '@/ui/screens/Minimap';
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
    // 새로고침 직전 20초 안에 방에 있었으면 같은 자리로 돌아간다
    resumeRoom();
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
            (screen === 'minigame' || screen === 'sandbox') && 'pointer-events-none',
          )}
        >
          {screen === 'onboarding' && <Onboarding />}
          {screen === 'lobby' && <Lobby />}
          {screen === 'sandbox' && <SandboxScreen />}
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

const MINIMAP_INTERVAL_MS = 200;

/**
 * 방에 연결된 최소 화면(3D 없음). 샌드박스 조립 담당이 SandboxHud로 바꾼다.
 * 미니맵 점은 handle에서 직접 읽어 초당 5번 그린다(React 상태를 거치지 않는다).
 */
function SandboxScreen() {
  const mapId = useRoomStore((s) => s.mapId);
  const channelLabel = useRoomStore((s) => s.channelLabel);
  const playerCount = useRoomStore((s) => s.playerCount);
  const status = useRoomStore((s) => s.status);
  const revealed = useRoomStore((s) => s.revealed);
  const selfId = useRoomStore((s) => s.selfId);
  const minimapRef = useRef<MinimapHandle>(null);

  useEffect(() => {
    const timer = setInterval(() => {
      const h = getRoomHandle();
      if (!h) return;
      const now = performance.now();
      const blocked = useRoomStore.getState().blocked;
      const others: Vec2[] = [];
      h.state.players.forEach((_, id) => {
        if (id === h.sessionId || blocked.includes(id)) return;
        const p = h.sample(id, now);
        if (p) others.push(p);
      });
      const me = h.state.players.get(h.sessionId);
      minimapRef.current?.draw({
        me: me ? { x: me.x, z: me.z, ry: me.ry } : null,
        others,
        cat: h.sampleCat(now),
      });
    }, MINIMAP_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);

  if (!mapId) return null;
  return (
    <div
      data-session-id={selfId ?? undefined}
      className="pointer-events-none relative h-full w-full select-none"
    >
      <div data-ui className="pointer-events-auto absolute top-2 left-2 flex items-center gap-2">
        <GameButton
          variant="secondary"
          className="h-11 px-3 text-base"
          onClick={() => void leaveRoom()}
        >
          <LogOut aria-hidden />
          나가기
        </GameButton>
        <p className="flex h-11 items-center gap-2 rounded-game border-3 border-ink bg-paper px-3 text-base font-extrabold">
          <span data-testid="channel-label">{channelLabel}</span>
          <Users aria-hidden className="size-4" />
          <span data-testid="player-count" aria-label={`접속 인원 ${playerCount}명`}>
            {playerCount}명
          </span>
        </p>
      </div>
      <ChatPanel className="absolute top-16 left-2" />
      <Minimap
        ref={minimapRef}
        map={MAPS[mapId]}
        portalsOpen={revealed || mapId === 'dong101'}
        className="absolute top-2 right-2"
      />
      {status === 'reconnecting' && (
        <p
          role="status"
          className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-game border-3 border-ink bg-accent px-4 py-2 text-lg font-extrabold"
        >
          다시 연결하는 중…
        </p>
      )}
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
