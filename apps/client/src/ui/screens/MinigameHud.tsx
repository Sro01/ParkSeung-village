import { MINIGAMES } from '@psv/shared';
import { Fish, Search, Timer, X } from 'lucide-react';
import { Fragment, useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { bindHudFrame, pressHudAction, useMinigameHud } from '@/store/hud';
import { useSessionStore } from '@/store/session';
import { cn } from '@/ui/cn';
import { ActionButton } from '@/ui/components/ActionButton';
import { HudChip, HudChipSep } from '@/ui/components/HudChip';
import { IconButton } from '@/ui/components/IconButton';

/** 행동 버튼 글자별 아이콘. 아이콘이 없으면 글자를 큰 원(88px) 안에 쓴다 */
const ACTION_ICONS: Record<string, ReactNode> = {
  '북어 던지기': <Fish aria-hidden />,
  '찾았다!': <Search aria-hidden />,
};

/**
 * 미니게임 진행 화면. 3D는 뒤의 캔버스가 그리고 여기는 겹쳐 놓는 글자·버튼만 있다.
 * 터치는 캔버스로 흘려보내고(pointer-events-none) 버튼만 data-ui로 받는다.
 */
export function MinigameHud() {
  const session = useSessionStore((s) => s.minigame);
  const quit = useSessionStore((s) => s.quitMinigame);
  const timerRef = useRef<HTMLSpanElement>(null);
  const meterRef = useRef<HTMLDivElement>(null);
  const scoreRef = useRef<HTMLSpanElement>(null);

  useEffect(
    () =>
      bindHudFrame({ timer: timerRef.current, meter: meterRef.current, score: scoreRef.current }),
    [],
  );

  if (!session) return null;
  const def = MINIGAMES[session.id];

  return (
    <div className="pointer-events-none relative h-full w-full select-none">
      {/* 가운데 묶음은 화면 가운데에 있다가, 좁은 폰에서 왼쪽 묶음에 닿으면 오른쪽으로 비켜난다 */}
      <div className="absolute inset-x-(--edge) top-(--edge) grid grid-cols-[1fr_auto_1fr] items-center gap-2 whitespace-nowrap">
        <div className="flex items-center gap-2">
          <IconButton data-ui label="나가기" onClick={quit} className="pointer-events-auto">
            <X aria-hidden />
          </IconButton>
          <HudChip>{def.name}</HudChip>
        </div>
        <TopCenter timerRef={timerRef} meterRef={meterRef} scoreRef={scoreRef} />
      </div>

      {session.status === 'loading' && (
        <CenterNote>
          <p className="text-title font-extrabold">불러오는 중…</p>
        </CenterNote>
      )}
      {session.status === 'error' && (
        <CenterNote>
          <p className="text-title font-extrabold">미니게임을 불러오지 못했어요</p>
          <p className="text-body text-fg-dim">나가기를 눌러 돌아가 주세요</p>
        </CenterNote>
      )}

      <Countdown />
      <Caption />
      <Action />
    </div>
  );
}

/** 위 가운데 한 줄: 핵심 숫자(점수) 하나를 크게, 보조 수치와 게이지는 작은 칩으로 옆에 붙인다(화면 가운데를 비운다) */
function TopCenter({
  timerRef,
  meterRef,
  scoreRef,
}: {
  timerRef: RefObject<HTMLSpanElement | null>;
  meterRef: RefObject<HTMLDivElement | null>;
  scoreRef: RefObject<HTMLSpanElement | null>;
}) {
  const showTimer = useMinigameHud((s) => s.showTimer);
  const unit = useMinigameHud((s) => s.scoreUnit);
  const meterLabel = useMinigameHud((s) => s.meterLabel);
  const stats = useMinigameHud((s) => s.stats);
  return (
    <div className="flex items-center gap-2">
      <div
        className={cn(
          'flex h-11 items-center gap-2 rounded-ui border border-line bg-glass px-3 text-fg text-shadow-scene',
          unit === null && 'hidden',
        )}
      >
        <span className="flex items-baseline gap-1">
          <span
            ref={scoreRef}
            data-testid="hud-score"
            className="text-display font-extrabold tabular-nums"
          />
          <span className="text-body font-semibold">{unit}</span>
        </span>
        <span className={cn('flex items-center gap-2', !showTimer && 'hidden')}>
          <HudChipSep />
          <Timer aria-hidden className="size-4 text-fg-dim" />
          <span
            ref={timerRef}
            aria-label="남은 시간"
            className="min-w-[3ch] text-title font-extrabold tabular-nums"
          />
        </span>
      </div>
      {stats && (
        <HudChip>
          {stats.map((part, i) => (
            <Fragment key={part}>
              {i > 0 && <HudChipSep />}
              <span>{part}</span>
            </Fragment>
          ))}
        </HudChip>
      )}
      <HudChip className={cn('gap-2', meterLabel === null && 'hidden')}>
        <span>{meterLabel}</span>
        <span className="h-1.5 w-16 overflow-hidden rounded-full bg-fg/20">
          <span
            ref={meterRef}
            data-testid="hud-meter"
            className="block h-full origin-left bg-hot"
            style={{ transform: 'scaleX(0)' }}
          />
        </span>
      </HudChip>
    </div>
  );
}

function CenterNote({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center">
      <div className="flex flex-col items-center gap-1 rounded-panel border border-line bg-glass-strong px-6 py-4 text-fg shadow-sheet">
        {children}
      </div>
    </div>
  );
}

function Countdown() {
  const countdown = useMinigameHud((s) => s.countdown);
  if (countdown === null) return null;
  return (
    <div className="absolute inset-0 flex items-center justify-center">
      <span
        key={countdown}
        role="status"
        className="inline-block origin-center scale-[3.4] text-display font-extrabold text-fg text-shadow-scene animate-fade-in"
      >
        {countdown > 0 ? countdown : '시작!'}
      </span>
    </div>
  );
}

function Caption() {
  const caption = useMinigameHud((s) => s.caption);
  if (!caption) return null;
  return (
    <div className="absolute inset-x-0 bottom-(--edge) flex justify-center px-32">
      <p
        key={caption}
        className="animate-fade-in rounded-ui bg-glass-strong px-4 py-2 text-center text-title font-extrabold break-keep text-fg text-shadow-scene"
      >
        {caption}
      </p>
    </div>
  );
}

function Action() {
  const label = useMinigameHud((s) => s.actionLabel);
  if (!label) return null;
  const icon = ACTION_ICONS[label];
  return (
    <div data-ui className="pointer-events-auto absolute right-(--edge) bottom-(--edge)">
      {/* 손가락마다 pointerdown이 따로 오므로 여러 손가락으로 눌러도 각각 1회 */}
      <ActionButton
        label={label}
        icon={icon}
        size={icon ? 'md' : 'lg'}
        onPointerDown={pressHudAction}
      />
    </div>
  );
}
