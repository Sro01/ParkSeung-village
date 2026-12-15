import { levelForPoints } from '@psv/game-core';
import { MAPS } from '@psv/shared';
import { BookOpen, LogOut, Settings as SettingsIcon, Shirt, Smile, Trophy, Users } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { bindSandboxMinimap, useSandboxHud } from '@/store/hud';
import { useProgressStore } from '@/store/progress';
import { leaveRoom, pressSandboxAction, useRoomStore } from '@/store/room';
import { useSessionStore } from '@/store/session';
import { cn } from '@/ui/cn';
import { GameButton } from '@/ui/components/GameButton';
import { CatHud } from './CatHud';
import { ChatPanel } from './ChatPanel';
import { Minimap, type MinimapHandle } from './Minimap';
import { PlayerMenu } from './PlayerMenu';
import { RevealOverlay } from './RevealOverlay';

const CHIP = 'flex h-11 items-center gap-2 rounded-game border-3 border-ink bg-paper px-3 text-base font-extrabold';

/**
 * 샌드박스 화면의 겹쳐 놓는 글자·버튼. 3D는 뒤의 캔버스가 그린다.
 * 프레임 값(위치)은 받지 않는다: 미니맵은 씬이 ref로 직접 그리고, 행동 버튼은 저장소 `action`이 바뀔 때만 다시 그린다.
 * 왼쪽 아래(조이스틱 자리)는 비워 둔다.
 */
export function SandboxHud() {
  const mapId = useRoomStore((s) => s.mapId);
  const revealed = useRoomStore((s) => s.revealed);
  const selfId = useRoomStore((s) => s.selfId);
  const revealing = useSandboxHud((s) => s.reveal !== null);
  const minimapRef = useRef<MinimapHandle>(null);

  // 미니맵 핸들은 펼침 상태에 따라 새로 만들어지므로 ref를 거쳐 그때그때의 것을 부른다
  useEffect(() => bindSandboxMinimap({ draw: (frame) => minimapRef.current?.draw(frame) }), []);

  if (!mapId) return null;
  // 반전 연출 동안은 HUD를 모두 내리고 자막만 둔다(조작은 씬이 잠근다)
  if (revealing) {
    return (
      <div data-session-id={selfId ?? undefined} className="relative h-full w-full">
        <RevealOverlay />
      </div>
    );
  }
  return (
    <div
      data-session-id={selfId ?? undefined}
      className="pointer-events-none relative h-full w-full select-none"
    >
      <TopLeft />
      <ChatPanel className="absolute top-16 left-2" />
      <Minimap
        ref={minimapRef}
        map={MAPS[mapId]}
        portalsOpen={revealed || mapId === 'dong101'}
        className="absolute top-2 right-2"
      />
      <StatusChip />
      <ActionArea />
      <PlayerMenuSlot />
      <CatHud />
      <SceneNotice />
      <ReconnectNotice />
    </div>
  );
}

function TopLeft() {
  const channelLabel = useRoomStore((s) => s.channelLabel);
  const playerCount = useRoomStore((s) => s.playerCount);
  return (
    <div data-ui className="pointer-events-auto absolute top-2 left-2 flex items-center gap-2">
      <GameButton variant="secondary" className="h-11 px-3 text-base" onClick={() => void leaveRoom()}>
        <LogOut aria-hidden />
        나가기
      </GameButton>
      <p className={CHIP}>
        <span data-testid="channel-label">{channelLabel}</span>
        <Users aria-hidden className="size-4" />
        <span data-testid="player-count" aria-label={`접속 인원 ${playerCount}명`}>
          {playerCount}명
        </span>
      </p>
    </div>
  );
}

/** 북어 개수·친밀도 단계(미니맵 왼쪽) */
function StatusChip() {
  const bugeo = useProgressStore((s) => s.progress?.bugeo ?? 0);
  const points = useProgressStore((s) => s.progress?.affinityPoints ?? 0);
  const level = levelForPoints(points);
  // 미니맵을 크게 펼치면 그 자리를 덮으므로 잠시 숨긴다
  const hidden = useSandboxHud((s) => s.minimapExpanded);
  if (hidden) return null;
  return (
    <p className={cn(CHIP, 'absolute top-2 right-[184px] h-9 text-sm')}>
      <span aria-label={`북어 ${bugeo}개`}>🐟 {bugeo}</span>
      <span className={cn('rounded-full px-2', level.level === 7 ? 'bg-accent' : 'bg-ink/10')}>
        {level.name}
      </span>
    </p>
  );
}

/** 오른쪽 아래: 보조 버튼 줄 + 상황에 따라 바뀌는 큰 행동 버튼 */
function ActionArea() {
  const action = useSandboxHud((s) => s.action);
  const setChatOpen = useSandboxHud((s) => s.setChatOpen);
  const openRankings = useSessionStore((s) => s.openRankings);
  const openSettings = useSessionStore((s) => s.setSettingsOpen);
  const openWardrobe = useSessionStore((s) => s.openWardrobe);
  const openCollection = useSessionStore((s) => s.openCollection);
  return (
    <div
      data-ui
      className="pointer-events-auto absolute right-2 bottom-2 flex flex-col items-end gap-2"
    >
      <div className="flex gap-2">
        <GameButton variant="secondary" aria-label="이모티콘·채팅" onClick={() => setChatOpen(true)}>
          <Smile aria-hidden />
        </GameButton>
        <GameButton variant="secondary" aria-label="옷장" onClick={openWardrobe}>
          <Shirt aria-hidden />
        </GameButton>
        <GameButton variant="secondary" aria-label="도감" onClick={openCollection}>
          <BookOpen aria-hidden />
        </GameButton>
        <GameButton variant="secondary" aria-label="랭킹" onClick={openRankings}>
          <Trophy aria-hidden />
        </GameButton>
        <GameButton variant="secondary" aria-label="설정" onClick={() => openSettings(true)}>
          <SettingsIcon aria-hidden />
        </GameButton>
      </div>
      {action?.hint && (
        <p className="max-w-56 rounded-game bg-paper/90 px-2 py-1 text-right text-sm font-bold">
          {action.hint}
        </p>
      )}
      {action && (
        <GameButton
          size="lg"
          className="h-20 max-w-72 rounded-game-lg px-6 text-2xl"
          disabled={action.disabled}
          onClick={pressSandboxAction}
        >
          {action.label}
        </GameButton>
      )}
    </div>
  );
}

function PlayerMenuSlot() {
  const menu = useSandboxHud((s) => s.playerMenu);
  const close = useSandboxHud((s) => s.setPlayerMenu);
  if (!menu) return null;
  return (
    <PlayerMenu
      playerId={menu.id}
      nickname={menu.nickname}
      onClose={() => close(null)}
      className="absolute top-16 left-1/2 -translate-x-1/2"
    />
  );
}

const TRAVEL_TEXT = { dong101: '101동 앞마당으로 가는 중…', parkseung: '박승마을로 가는 중…' } as const;

function SceneNotice() {
  const scene = useSandboxHud((s) => s.scene);
  const travel = useSandboxHud((s) => s.travel);
  if (!travel && scene !== 'loading' && scene !== 'error') return null;
  return (
    <p className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-game border-3 border-ink bg-paper px-5 py-3 text-xl font-extrabold">
      {travel
        ? TRAVEL_TEXT[travel]
        : scene === 'loading'
          ? '마을을 불러오는 중…'
          : '마을을 그리지 못했어요. 나갔다가 다시 들어와 주세요'}
    </p>
  );
}

function ReconnectNotice() {
  const status = useRoomStore((s) => s.status);
  if (status !== 'reconnecting') return null;
  return (
    <p
      role="status"
      className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-game border-3 border-ink bg-accent px-4 py-2 text-lg font-extrabold"
    >
      다시 연결하는 중…
    </p>
  );
}
