import { APPEASE_PAT_TAPS, APPEASE_PAT_WINDOW_MS, PAT_MAX_TAPS_PER_SEC } from '@psv/shared';
import { useEffect, useRef } from 'react';
import { UI_ATTR } from '@/input/actions';
import { ACT_KEYS } from '@/input/keyboard';
import { ActionButton } from '@/ui/components/ActionButton';

/** 처음 두드릴 때까지 기다리는 시간. 서버 팡팡 창(8초) 안에 결과를 보내도록 3초 창과 합쳐 7초 */
export const PAT_START_WAIT_MS = 4000;

export interface PatMashResult {
  taps: number;
  windowMs: number;
}

export interface PatMashProps {
  onSuccess(result: PatMashResult): void;
  onFail(result: PatMashResult): void;
  /** 머리말(예: "이제 궁디팡팡!") */
  title?: string;
  /** 시계(테스트용) */
  now?: () => number;
}

// 서버의 "초당 20탭" 검사보다 짧은 시간으로 보고하지 않는다(여러 손가락이 같은 순간에 닿은 경우)
const MIN_MS_PER_TAP = 1000 / PAT_MAX_TAPS_PER_SEC;

/**
 * 궁디팡팡 연타: 첫 탭부터 3초 안에 10번. 화면 어디를 눌러도(손가락마다) 한 번씩 센다.
 * 게이지·남은 시간은 ref로 바로 그린다(React 상태를 거치지 않는다).
 */
export function PatMash({
  onSuccess,
  onFail,
  title = '궁디팡팡!',
  now = () => performance.now(),
}: PatMashProps) {
  const gaugeRef = useRef<HTMLDivElement>(null);
  const countRef = useRef<HTMLSpanElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const handlers = useRef({ onSuccess, onFail, now });
  useEffect(() => {
    handlers.current = { onSuccess, onFail, now };
  });
  const run = useRef<{ tap(): void } | null>(null);

  useEffect(() => {
    let taps = 0;
    let start: number | null = null;
    let done = false;
    let deadline: ReturnType<typeof setTimeout> | null = null;

    const draw = (left: number) => {
      if (gaugeRef.current)
        gaugeRef.current.style.transform = `scaleX(${Math.min(1, taps / APPEASE_PAT_TAPS)})`;
      if (countRef.current)
        countRef.current.textContent = `${Math.min(taps, APPEASE_PAT_TAPS)}/${APPEASE_PAT_TAPS}`;
      if (timeRef.current)
        timeRef.current.textContent = `${(Math.max(0, left) / 1000).toFixed(1)}초`;
    };

    const finish = (success: boolean) => {
      if (done) return;
      done = true;
      if (deadline) clearTimeout(deadline);
      clearInterval(ticker);
      const elapsed =
        start === null ? 0 : Math.min(APPEASE_PAT_WINDOW_MS, handlers.current.now() - start);
      const windowMs = Math.max(1, Math.round(Math.max(elapsed, taps * MIN_MS_PER_TAP)));
      const result = { taps, windowMs };
      if (success) handlers.current.onSuccess(result);
      else handlers.current.onFail(result);
    };

    deadline = setTimeout(() => finish(false), PAT_START_WAIT_MS);
    const ticker = setInterval(() => {
      if (start !== null) draw(APPEASE_PAT_WINDOW_MS - (handlers.current.now() - start));
    }, 100);
    draw(APPEASE_PAT_WINDOW_MS);

    run.current = {
      tap() {
        if (done) return;
        const t = handlers.current.now();
        if (start === null) {
          start = t;
          if (deadline) clearTimeout(deadline);
          deadline = setTimeout(() => finish(false), APPEASE_PAT_WINDOW_MS);
        }
        taps += 1;
        draw(APPEASE_PAT_WINDOW_MS - (t - start));
        if (taps >= APPEASE_PAT_TAPS && t - start <= APPEASE_PAT_WINDOW_MS) finish(true);
      },
    };

    const onKey = (e: KeyboardEvent) => {
      if (!e.repeat && ACT_KEYS.has(e.code)) run.current?.tap();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      done = true;
      if (deadline) clearTimeout(deadline);
      clearInterval(ticker);
      window.removeEventListener('keydown', onKey);
      run.current = null;
    };
  }, []);

  return (
    <div
      {...{ [UI_ATTR]: '' }}
      data-testid="pat-mash"
      role="dialog"
      aria-label="궁디팡팡 연타"
      className="pointer-events-auto absolute inset-0 z-(--z-effect) touch-none select-none"
      onPointerDown={(e) => {
        e.preventDefault();
        run.current?.tap();
      }}
    >
      {/* 위 가운데 두 번째 줄: 씅질이와 가운데를 가리지 않는 얇은 게이지 */}
      <div className="pointer-events-none absolute top-[calc(var(--edge)+52px)] left-1/2 flex w-[min(340px,calc(100%-2*var(--edge)))] -translate-x-1/2 flex-col gap-1 rounded-ui border border-line bg-glass-strong px-3 py-2 text-fg shadow-sheet">
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-body font-extrabold">{title}</p>
          <p className="flex gap-2 text-body font-extrabold tabular-nums">
            <span ref={countRef} aria-label="두드린 횟수" />
            <span ref={timeRef} aria-label="남은 시간" />
          </p>
        </div>
        <div className="relative h-1.5 w-full overflow-hidden rounded-ui bg-fg/20">
          <div
            ref={gaugeRef}
            className="absolute inset-0 origin-left bg-hot"
            style={{ transform: 'scaleX(0)' }}
          />
        </div>
        <p className="text-caption font-medium text-fg-dim">
          3초 안에 {APPEASE_PAT_TAPS}번! 화면 어디든 두드려요
        </p>
      </div>
      <ActionButton
        tabIndex={-1}
        label="팡팡!"
        size="lg"
        className="absolute right-(--edge) bottom-(--edge)"
      />
    </div>
  );
}
