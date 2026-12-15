import { MINIGAMES } from '@psv/shared';
import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { bindHudFrame, pressHudAction, useMinigameHud } from '@/store/hud';
import { useSessionStore } from '@/store/session';
import { cn } from '@/ui/cn';
import { GameButton } from '@/ui/components/GameButton';
import { Panel } from '@/ui/components/Panel';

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
      <div data-ui className="pointer-events-auto absolute top-3 left-3">
        <GameButton variant="secondary" onClick={quit} aria-label="나가기">
          <X aria-hidden />
          나가기
        </GameButton>
      </div>

      <TopCenter name={def.name} timerRef={timerRef} meterRef={meterRef} />

      <ScoreChip scoreRef={scoreRef} />

      {session.status === 'loading' && (
        <CenterPanel>
          <p className="text-xl font-extrabold">불러오는 중…</p>
        </CenterPanel>
      )}
      {session.status === 'error' && (
        <CenterPanel>
          <p className="text-xl font-extrabold">미니게임을 불러오지 못했어요</p>
          <p className="text-base text-ink/70">나가기를 눌러 돌아가 주세요</p>
        </CenterPanel>
      )}

      <Countdown />
      <Caption />
      <ActionButton />
    </div>
  );
}

function TopCenter({
  name,
  timerRef,
  meterRef,
}: {
  name: string;
  timerRef: RefObject<HTMLSpanElement | null>;
  meterRef: RefObject<HTMLDivElement | null>;
}) {
  const showTimer = useMinigameHud((s) => s.showTimer);
  const meterLabel = useMinigameHud((s) => s.meterLabel);
  return (
    <div className="absolute top-3 left-1/2 flex w-[min(22rem,45%)] -translate-x-1/2 flex-col items-center gap-2">
      <div className="flex items-center gap-2 rounded-game border-3 border-ink bg-paper px-4 py-1 shadow-[0_3px_0_0_var(--color-ink)]">
        <span className="text-base font-extrabold">{name}</span>
        <span
          ref={timerRef}
          aria-label="남은 시간"
          className={cn(
            'min-w-[3.2ch] text-right text-2xl font-black tabular-nums',
            !showTimer && 'hidden',
          )}
        />
      </div>
      <div className={cn('flex w-full items-center gap-2', meterLabel === null && 'invisible')}>
        <span className="text-outline shrink-0 text-base font-black text-white">{meterLabel}</span>
        <div className="h-5 flex-1 overflow-hidden rounded-full border-3 border-ink bg-paper">
          <div
            ref={meterRef}
            data-testid="hud-meter"
            className="h-full origin-left bg-danger"
            style={{ transform: 'scaleX(0)' }}
          />
        </div>
      </div>
    </div>
  );
}

function ScoreChip({ scoreRef }: { scoreRef: RefObject<HTMLSpanElement | null> }) {
  const unit = useMinigameHud((s) => s.scoreUnit);
  return (
    <div
      className={cn(
        'absolute top-3 right-3 flex items-baseline gap-1 rounded-game border-3 border-ink bg-accent px-4 py-1 shadow-[0_3px_0_0_var(--color-ink)]',
        unit === null && 'hidden',
      )}
    >
      <span ref={scoreRef} data-testid="hud-score" className="text-3xl font-black tabular-nums" />
      <span className="text-lg font-extrabold">{unit}</span>
    </div>
  );
}

function CenterPanel({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center">
      <Panel className="items-center">{children}</Panel>
    </div>
  );
}

function Countdown() {
  const countdown = useMinigameHud((s) => s.countdown);
  if (countdown === null) return null;
  return (
    <div className="absolute inset-0 flex items-center justify-center">
      <span key={countdown} role="status" className="text-outline text-8xl font-black text-white">
        {countdown > 0 ? countdown : '시작!'}
      </span>
    </div>
  );
}

function Caption() {
  const caption = useMinigameHud((s) => s.caption);
  if (!caption) return null;
  return (
    <div className="absolute inset-x-0 bottom-4 flex justify-center">
      <span
        key={caption}
        className="text-outline px-6 text-center text-4xl font-black break-keep text-white"
      >
        {caption}
      </span>
    </div>
  );
}

function ActionButton() {
  const label = useMinigameHud((s) => s.actionLabel);
  if (!label) return null;
  return (
    <div data-ui className="pointer-events-auto absolute right-3 bottom-3">
      {/* 손가락마다 pointerdown이 따로 오므로 여러 손가락으로 눌러도 각각 1회 */}
      <button
        type="button"
        onPointerDown={pressHudAction}
        className="game-press flex size-32 cursor-pointer items-center justify-center rounded-full border-4 text-center leading-tight break-keep border-ink bg-danger text-3xl font-black text-white text-shadow-game [--press-color:var(--color-danger-deep)]"
      >
        {label}
      </button>
    </div>
  );
}
