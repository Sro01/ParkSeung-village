import { SNOWBALL_MAX } from '@psv/shared';
import { ArrowDownToLine, CircleDotDashed, Layers2, Snowflake } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { REFILL_MS } from '@/render/sandbox/snow/snowRules';
import { useFloatsCovered } from '@/store/cat';
import { pressRollSnow, throwSnow, useSnowStore } from '@/store/snow';
import { cn } from '@/ui/cn';

/**
 * 눈 놀이 맵의 버튼 묶음. 오른쪽 아래 행동 버튼(E)이 떠도 겹치지 않게 늘 그 왼쪽에 한 줄로 둔다.
 * 메뉴·시트가 열려 있거나 연타 중이면 내린다
 */
export function SnowControls() {
  const status = useSnowStore((s) => s.status);
  const covered = useFloatsCovered();
  if (!status) return null;
  return (
    <>
      <FrostEdge struck={status.struck} />
      {!covered && (
        <div className="absolute right-[calc(var(--edge)+var(--snow-gap))] bottom-(--edge) flex items-end gap-3">
          <RollButton />
          <ThrowButton />
        </div>
      )}
    </>
  );
}

const ROUND =
  'press focus-ring pointer-events-auto relative grid cursor-pointer place-items-center rounded-full border border-line-strong bg-glass-strong text-fg shadow-sheet disabled:cursor-not-allowed disabled:text-fg-mute';

function KeyHint({ children }: { children: string }) {
  return (
    <kbd
      aria-hidden
      className="absolute -top-1 -left-1 hidden min-w-5 rounded-chip bg-panel px-1 text-center text-caption font-semibold text-fg [@media(pointer:fine)]:block"
    >
      {children}
    </kbd>
  );
}

const LABEL =
  'rounded-ui bg-glass px-2 text-center text-body font-extrabold break-keep text-fg text-shadow-scene';

function ThrowButton() {
  const status = useSnowStore((s) => s.status);
  if (!status) return null;
  const { balls, refillAt, canThrow, hits } = status;
  return (
    <div className="flex flex-col items-center gap-1">
      {hits > 0 && (
        <p
          key={hits}
          aria-label={`맞힌 횟수 ${hits}번`}
          className="animate-coin-pop rounded-ui bg-glass-strong px-2 text-body font-extrabold text-accent tabular-nums"
        >
          {hits}번 맞힘
        </p>
      )}
      <button
        type="button"
        data-ui
        aria-label={`눈 던지기 (${balls}개)`}
        disabled={!canThrow || balls === 0}
        onClick={throwSnow}
        className={cn(ROUND, 'size-(--action)')}
      >
        <Snowflake aria-hidden className="size-8 -translate-y-1.5" />
        <span aria-hidden className="absolute bottom-3 flex gap-1">
          {Array.from({ length: SNOWBALL_MAX }, (_, i) => (
            <Pip key={i} full={i < balls} refillAt={i === balls ? refillAt : null} />
          ))}
        </span>
        <KeyHint>F</KeyHint>
      </button>
      <span aria-hidden className={LABEL}>
        던지기
      </span>
    </div>
  );
}

function RollButton() {
  const canRoll = useSnowStore((s) => s.status?.canRoll ?? false);
  const rolling = useSnowStore((s) => s.status?.rolling ?? false);
  const stackable = useSnowStore((s) => s.status?.stackable ?? false);
  const small = useSnowStore((s) => s.status?.small ?? false);
  // 작은 덩이도 곁의 눈사람에는 쌓을 수 있다
  const growing = rolling && small && !stackable;
  const label = !rolling ? '굴리기' : stackable ? '쌓기' : growing ? '더 굴리기' : '내려놓기';
  const Icon = !rolling || growing ? CircleDotDashed : stackable ? Layers2 : ArrowDownToLine;
  return (
    <div className="flex flex-col items-center gap-1">
      <button
        type="button"
        data-ui
        aria-label={`눈덩이 ${label}`}
        disabled={!canRoll}
        onClick={pressRollSnow}
        className={cn(ROUND, 'size-14', rolling && !growing && 'border-accent text-accent')}
      >
        <Icon aria-hidden className="size-6" />
        <KeyHint>R</KeyHint>
      </button>
      <span aria-hidden className={LABEL}>
        {label}
      </span>
    </div>
  );
}

/** 눈덩이 한 개. 채워지는 중이면 남은 시간만큼 이어서 차오른다 */
function Pip({ full, refillAt }: { full: boolean; refillAt: number | null }) {
  const fill = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (!fill.current || refillAt === null) return;
    // 던질 때마다 처음부터 차오르지 않게 이미 지난 시간을 건너뛴다
    fill.current.style.animationDuration = `${REFILL_MS}ms`;
    fill.current.style.animationDelay = `${refillAt - performance.now() - REFILL_MS}ms`;
  }, [refillAt]);
  return (
    <span className="relative size-2.5 overflow-hidden rounded-full bg-fg/25">
      {(full || refillAt !== null) && (
        <span
          ref={fill}
          key={refillAt ?? 'full'}
          className={cn('absolute inset-0 rounded-full bg-fg', !full && 'animate-snow-refill')}
        />
      )}
    </span>
  );
}

/** 내가 맞으면 화면 가장자리에 서리가 끼었다 걷힌다 */
function FrostEdge({ struck }: { struck: number }) {
  if (struck === 0) return null;
  return (
    <div
      key={struck}
      aria-hidden
      className="absolute inset-0 animate-frost bg-[radial-gradient(ellipse_at_center,transparent_55%,rgb(225_240_255/0.75)_100%)] opacity-0"
    />
  );
}
