import { SNOWBALL_MAX } from '@psv/shared';
import { ArrowDownToLine, CircleDotDashed, Layers2, Snowflake, X } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { REFILL_MS } from '@/render/sandbox/snow/snowRules';
import { useFloatsCovered } from '@/store/cat';
import { pressRollSnow, useSnowStore } from '@/store/snow';
import { cn } from '@/ui/cn';
import { FanButton } from '../FanButton';
import { useThrowPress } from './useThrowPress';

/** 눈 놀이 맵의 부채꼴 버튼(가운데 던지기, 위 굴리기). 지금 쓸 수 없는 것과, 메뉴·시트가 열려 있거나 연타 중이면 내린다 */
export function SnowControls() {
  const status = useSnowStore((s) => s.status);
  const covered = useFloatsCovered();
  if (!status) return null;
  return (
    <>
      <FrostEdge struck={status.struck} />
      {!covered && (
        <>
          {status.canAim && <ThrowButton />}
          {(status.canRoll || status.rolling) && <RollButton />}
        </>
      )}
    </>
  );
}

// 위에는 낮은 화면에서 시점 버튼이, 오른쪽에는 굴리기 버튼이 있어 왼쪽 옆에 띄운다
const TIP =
  'absolute top-0 right-full mr-2 rounded-ui bg-glass-strong px-2 text-body font-extrabold whitespace-nowrap';

function ThrowButton() {
  const status = useSnowStore((s) => s.status);
  const { phase, handlers } = useThrowPress();
  if (!status) return null;
  const { balls, refillAt, canThrow, hits } = status;
  const cancelling = phase === 'cancel';
  const tip = cancelling
    ? '떼면 취소'
    : phase !== 'aim'
      ? null
      : !canThrow
        ? '지금은 못 던져요'
        : balls === 0
          ? '채우는 중'
          : null;
  return (
    <>
      <div className="fan-slot absolute size-(--fan-size) [--fan-at:var(--fan-middle)]">
        {tip && (
          <p role="status" className={cn(TIP, 'text-fg')}>
            {tip}
          </p>
        )}
        {hits > 0 && !tip && (
          <p
            key={hits}
            aria-label={`맞힌 횟수 ${hits}번`}
            className={cn(TIP, 'animate-coin-pop text-accent tabular-nums')}
          >
            {hits}번 맞힘
          </p>
        )}
      </div>
      <FanButton
        slot="middle"
        label={`눈 던지기 (${balls}개)`}
        keyHint="F"
        badge={Array.from({ length: SNOWBALL_MAX }, (_, i) => (
          <Pip key={i} full={i < balls} refillAt={i === balls ? refillAt : null} />
        ))}
        // 눈덩이가 없어도 눌러서 겨눌 수는 있어야 해 disabled로 막지 않는다
        aria-disabled={!canThrow || balls === 0}
        {...handlers}
        className={cn(phase === 'aim' && 'border-accent')}
      >
        {cancelling ? <X aria-hidden /> : <Snowflake aria-hidden />}
      </FanButton>
    </>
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
    <FanButton
      slot="top"
      label={`눈덩이 ${label}`}
      keyHint="R"
      accent={rolling && !growing}
      disabled={!canRoll}
      onClick={pressRollSnow}
    >
      <Icon aria-hidden />
    </FanButton>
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
    <span className="relative size-2 overflow-hidden rounded-full bg-fg/25">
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
