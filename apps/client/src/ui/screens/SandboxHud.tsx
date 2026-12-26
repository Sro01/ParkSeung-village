import { EVENT_MAP, MAPS } from '@psv/shared';
import {
  BookOpen,
  Cat,
  Coffee,
  DoorOpen,
  Fish,
  Flame,
  Gamepad2,
  Gift,
  Hand,
  House,
  LogOut,
  Menu,
  Paintbrush,
  Settings as SettingsIcon,
  Shirt,
  TreePine,
  Trophy,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { useXmasOpen } from '@/platform/xmasEvent';
import { openPortals } from '@/render/sandbox/sandboxRules';
import { useCatStore } from '@/store/cat';
import { leaveHome, useHomeStore } from '@/store/home';
import { bindSandboxMinimap, useSandboxHud, type SandboxAction } from '@/store/hud';
import { useProgressStore } from '@/store/progress';
import { leaveRoom, pressSandboxAction, travelToMap, useRoomStore } from '@/store/room';
import { useSessionStore } from '@/store/session';
import { useSnowStore } from '@/store/snow';
import { cn } from '@/ui/cn';
import { ActionButton } from '@/ui/components/ActionButton';
import { HudChip, HudChipSep } from '@/ui/components/HudChip';
import { IconButton } from '@/ui/components/IconButton';
import { HintBubble } from '@/ui/hints/HintBubble';
import { ListRow } from '@/ui/components/ListRow';
import { Sheet, SheetContent, SheetTrigger } from '@/ui/components/Sheet';
import { AffinityBar } from './AffinityBar';
import { CatHud } from './CatHud';
import { ChatPanel } from './ChatPanel';
import { FloatActions } from './FloatActions';
import { EditBar } from './home/EditBar';
import { FurnitureShop } from './home/FurnitureShop';
import { HomeBar } from './home/HomeBar';
import { HouseConfirm } from './home/HouseConfirm';
import { HouseList } from './home/HouseList';
import { JumpButton } from './JumpButton';
import { Minimap, type MinimapHandle } from './Minimap';
import { PlayerMenu } from './PlayerMenu';
import { RevealOverlay } from './RevealOverlay';
import { SnowControls } from './snow/SnowControls';
import { SnowmanEditor } from './snow/SnowmanEditor';
import { TreatControls } from './TreatControls';
import { ViewToggle } from './ViewToggle';
import { VillageChip } from './VillagePanel';

/**
 * 샌드박스 화면의 겹쳐 놓는 글자·버튼. 3D는 뒤의 캔버스가 그린다.
 * 상시 요소는 넷: 왼쪽 위 메뉴 버튼 + 정보 칩과 그 아래 채팅(펴면 닫을 때까지 남는다), 오른쪽 위 미니맵.
 * 오른쪽 아래 행동 버튼은 해당될 때만 나온다. 왼쪽 아래(조이스틱)와 가운데(캐릭터·씅질이)는 비워 둔다.
 * 앉기·눕기·그네·켜고 끄기는 물건 위에 떠 있는 버튼(FloatActions)이 맡는다.
 * 마이룸에서는 미니맵 자리에 집 버튼이 오고, 꾸미는 동안에는 아래 스트립만 남긴다.
 * 처음 안내 말풍선은 왼쪽 위 칩 아래에 잠깐 뜬다.
 * 프레임 값(위치)은 받지 않는다: 미니맵은 씬이 ref로 직접 그리고, 행동 버튼은 저장소 `action`이 바뀔 때만 다시 그린다.
 */
export function SandboxHud() {
  const mapId = useRoomStore((s) => s.mapId);
  const kind = useRoomStore((s) => s.kind);
  const revealed = useRoomStore((s) => s.revealed);
  const selfId = useRoomStore((s) => s.selfId);
  const revealing = useSandboxHud((s) => s.reveal !== null);
  const menuOpen = useSandboxHud((s) => s.menuOpen);
  const editing = useHomeStore((s) => s.editing);
  const shopOpen = useHomeStore((s) => s.shopOpen);
  const eventOpen = useXmasOpen();
  const portals = useMemo(
    () => (mapId && kind ? openPortals(MAPS[mapId], kind, revealed, eventOpen) : []),
    [mapId, kind, revealed, eventOpen],
  );
  const minimapRef = useRef<MinimapHandle>(null);

  // 미니맵 핸들은 펼침 상태에 따라 새로 만들어지므로 ref를 거쳐 그때그때의 것을 부른다
  useEffect(() => bindSandboxMinimap({ draw: (frame) => minimapRef.current?.draw(frame) }), []);
  // 미니게임·옷장 등으로 화면이 바뀌었다 돌아올 때 서랍이 저절로 다시 열리지 않게
  useEffect(() => () => useSandboxHud.getState().setMenuOpen(false), []);

  if (!mapId) return null;
  // 반전 연출 동안은 HUD를 모두 내리고 자막만 둔다(조작은 씬이 잠근다)
  if (revealing) {
    return (
      <div data-session-id={selfId ?? undefined} className="relative h-full w-full">
        <RevealOverlay />
      </div>
    );
  }
  const atHome = mapId === 'myroom';
  if (editing) {
    return (
      <div
        data-session-id={selfId ?? undefined}
        className="pointer-events-none relative h-full w-full select-none"
      >
        {!shopOpen && <EditBar />}
        <FurnitureShop />
        <ReconnectNotice className="top-(--edge)" />
      </div>
    );
  }
  return (
    <div
      data-session-id={selfId ?? undefined}
      className="pointer-events-none relative h-full w-full select-none"
    >
      <div className="absolute top-(--edge) bottom-(--edge) left-(--edge) flex flex-col items-start gap-0.5">
        <div className="flex items-center gap-2">
          <MenuDrawer />
          <InfoChip />
        </div>
        {/* 이벤트 맵에는 마을 장식이 없다 */}
        {!atHome && mapId !== EVENT_MAP && <VillageChip />}
        <ChatPanel />
        <HintBubble />
      </div>
      {/* 서랍이 오른쪽을 덮는 동안은 같은 자리의 미니맵을 내린다(펼침 상태는 그대로) */}
      {!menuOpen && !atHome && (
        <Minimap
          ref={minimapRef}
          map={MAPS[mapId]}
          portals={portals}
          className="absolute top-(--edge) right-(--edge)"
        />
      )}
      {!menuOpen && !shopOpen && <HomeBar className="absolute top-(--edge) right-(--edge)" />}
      {!menuOpen && !shopOpen && <ViewToggle />}
      {/* 뒤에 오는 패널·버튼이 떠 있는 버튼을 덮고, 말풍선보다는 위에 온다 */}
      <FloatActions />
      <SnowControls />
      <JumpButton />
      <ActionArea />
      <SnowmanEditor />
      <PlayerMenuSlot />
      <CatHud />
      <HouseList />
      <HouseConfirm />
      <FurnitureShop />
      <SceneNotice />
      <ReconnectNotice className="bottom-(--edge)" />
      {/* 날아가는 코인이 담기는 곳. 키가 있어야 연출·꾸미기로 바뀔 때 다시 쓰이지 않고 함께 사라진다 */}
      <div key="coin-layer" data-coin-layer />
    </div>
  );
}

/** 채널·인원·씅코인·북어를 한 칩에(표시 전용이라 터치는 뒤의 캔버스로 간다) */
function InfoChip() {
  const channelLabel = useRoomStore((s) => s.channelLabel);
  const playerCount = useRoomStore((s) => s.playerCount);
  const coin = useProgressStore((s) => s.progress?.coin ?? 0);
  const bugeo = useProgressStore((s) => s.progress?.bugeo ?? 0);
  return (
    <HudChip>
      <span data-testid="channel-label" className="max-w-40 truncate">
        {channelLabel}
      </span>
      <HudChipSep />
      <Users aria-hidden />
      <span data-testid="player-count" aria-label={`접속 인원 ${playerCount}명`}>
        {playerCount}명
      </span>
      <HudChipSep />
      <span data-coin-chip aria-label={`씅코인 ${coin}개`}>
        🪙 {coin}
      </span>
      <span aria-label={`북어 ${bugeo}개`}>🐟 {bugeo}</span>
    </HudChip>
  );
}

/** 보조 기능을 접어 둔 오른쪽 서랍. 항목 이름(옷장·도감·랭킹·설정·나가기)이 그대로 버튼 이름이다 */
function MenuDrawer() {
  const open = useSandboxHud((s) => s.menuOpen);
  const setOpen = useSandboxHud((s) => s.setMenuOpen);
  const mapId = useRoomStore((s) => s.mapId);
  const eventOpen = useXmasOpen();
  const chased = useCatStore((s) => s.chasedSince !== null);
  const openRankings = useSessionStore((s) => s.openRankings);
  const openSettings = useSessionStore((s) => s.setSettingsOpen);
  const openWardrobe = useSessionStore((s) => s.openWardrobe);
  const openCollection = useSessionStore((s) => s.openCollection);
  const points = useProgressStore((s) => s.progress?.affinityPoints ?? 0);
  const coin = useProgressStore((s) => s.progress?.coin ?? 0);
  const bugeo = useProgressStore((s) => s.progress?.bugeo ?? 0);
  // 항목을 골라 닫을 때는 여는 버튼으로 포커스를 돌리지 않는다(곧 열릴 화면·대화상자가 가져간다)
  const chose = useRef(false);
  const choose = (run: () => void) => () => {
    chose.current = true;
    setOpen(false);
    run();
  };

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <IconButton label="메뉴" data-ui className="pointer-events-auto">
          <Menu />
        </IconButton>
      </SheetTrigger>
      <SheetContent
        title="메뉴"
        onCloseAutoFocus={(e) => {
          if (chose.current) e.preventDefault();
          chose.current = false;
        }}
      >
        <div className="flex flex-col gap-1 px-2 pt-1 pb-2 text-caption text-fg-dim">
          <AffinityBar points={points} />
          <span>
            🪙 씅코인 {coin}개 · 🐟 북어 {bugeo}개
          </span>
        </div>
        <nav aria-label="메뉴 항목" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <ListRow icon={<Shirt aria-hidden />} onClick={choose(openWardrobe)}>
            옷장
          </ListRow>
          <ListRow icon={<BookOpen aria-hidden />} onClick={choose(openCollection)}>
            도감
          </ListRow>
          <ListRow icon={<Trophy aria-hidden />} onClick={choose(openRankings)}>
            랭킹
          </ListRow>
          <ListRow icon={<SettingsIcon aria-hidden />} onClick={choose(() => openSettings(true))}>
            설정
          </ListRow>
          <div className="mt-auto border-t border-line pt-1">
            {mapId === EVENT_MAP ? (
              <ListRow
                icon={<DoorOpen aria-hidden />}
                onClick={choose(() => travelToMap('parkseung'))}
              >
                박승마을로 돌아가기
              </ListRow>
            ) : (
              eventOpen && (
                <ListRow
                  icon={<TreePine aria-hidden />}
                  disabled={chased}
                  trailing={chased ? '쫓기는 중' : undefined}
                  onClick={choose(() => travelToMap(EVENT_MAP))}
                >
                  크리스마스 마을로
                </ListRow>
              )
            )}
            {mapId === 'myroom' && (
              <ListRow icon={<DoorOpen aria-hidden />} onClick={choose(leaveHome)}>
                박승마을로 나가기
              </ListRow>
            )}
            <ListRow
              tone="danger"
              icon={<LogOut aria-hidden />}
              onClick={choose(() => void leaveRoom())}
            >
              나가기
            </ListRow>
          </div>
        </nav>
      </SheetContent>
    </Sheet>
  );
}

const ACTION_ICONS: Record<SandboxAction['kind'], typeof Cat> = {
  minigame: Gamepad2,
  portal: DoorOpen,
  house: House,
  snowman: Paintbrush,
  catMenu: Cat,
  giveBugeo: Fish,
  patMash: Hand,
  statue: Gift,
  treat: Flame,
};

/** 오른쪽 아래: 상황에 따라 바뀌는 행동 버튼 하나(연타 중에는 연타 버튼이 그 자리를 쓴다) */
function ActionArea() {
  const action = useSandboxHud((s) => s.action);
  const mashing = useCatStore((s) => s.patMash !== null);
  const decorating = useSnowStore((s) => s.editing !== null);
  if (mashing || decorating || !action) return null;
  const Icon =
    action.kind === 'treat' && action.treat === 'cocoa' ? Coffee : ACTION_ICONS[action.kind];
  return (
    <>
      {/* 점프 버튼 왼쪽, 던지기 버튼 위에 뜨는 글보다 높은 곳 */}
      <div className="absolute right-[calc(var(--edge)+var(--action)+8px)] bottom-[calc(var(--edge)+var(--jump-lift)+26px)] flex flex-col items-end gap-2">
        {action.hint && (
          <p className="max-w-56 rounded-ui bg-glass-strong px-2 py-1 text-center text-caption font-semibold text-fg">
            {action.hint}
          </p>
        )}
        <TreatControls />
      </div>
      <div data-coin-source="action" className="absolute right-(--edge) bottom-(--edge)">
        <ActionButton
          data-ui
          className="pointer-events-auto"
          label={action.label}
          icon={<Icon aria-hidden />}
          keyHint="E"
          disabled={action.disabled}
          onClick={pressSandboxAction}
        />
      </div>
    </>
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

const TRAVEL_TEXT = {
  dong101: '101동 앞마당으로 가는 중…',
  parkseung: '박승마을로 가는 중…',
  myroom: '집에 들어가는 중…',
  xmas: '크리스마스 마을로 가는 중…',
} as const;

function SceneNotice() {
  const scene = useSandboxHud((s) => s.scene);
  const travel = useSandboxHud((s) => s.travel);
  const place = useRoomStore((s) => (s.mapId === 'myroom' ? '집' : '마을'));
  if (!travel && scene !== 'loading' && scene !== 'error') return null;
  return (
    <p className="absolute top-1/2 left-1/2 max-w-[80%] -translate-x-1/2 -translate-y-1/2 rounded-panel border border-line bg-glass-strong px-5 py-3 text-center text-title font-semibold text-fg">
      {travel
        ? TRAVEL_TEXT[travel]
        : scene === 'loading'
          ? `${place}을 불러오는 중…`
          : `${place}을 그리지 못했어요. 나갔다가 다시 들어와 주세요`}
    </p>
  );
}

function ReconnectNotice({ className }: { className: string }) {
  const status = useRoomStore((s) => s.status);
  if (status !== 'reconnecting') return null;
  return (
    <p
      role="status"
      className={cn(
        'absolute left-1/2 -translate-x-1/2 rounded-ui border border-accent/60 bg-glass-strong px-3 py-2 text-body font-semibold text-fg',
        className,
      )}
    >
      다시 연결하는 중…
    </p>
  );
}
