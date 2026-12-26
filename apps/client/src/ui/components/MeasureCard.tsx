import { MINIGAMES } from '@psv/shared';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { recordFrames, type FrameReport, type QualityMark } from '@/render/frameRecorder';
import { getStage } from '@/render/stage';
import { useRoomStore } from '@/store/roomState';
import { useSessionStore } from '@/store/session';
import { cn } from '@/ui/cn';
import { GameButton } from './GameButton';

const SECONDS = 60;
/** 카드에 적는 화질 변화 수. 더 많으면 뒤의 것만 적는다 */
const MAX_CHANGES = 4;

interface Result extends FrameReport {
  place: string;
  qualityFixed: boolean;
}

/** 지금 있는 곳. 스크린샷 한 장으로 어디서 쟀는지 알 수 있게 카드에 적는다(마을 코드는 뺀다) */
function placeName(): string {
  const { minigame } = useSessionStore.getState();
  if (minigame) return MINIGAMES[minigame.id].name;
  const { channelLabel, playerCount } = useRoomStore.getState();
  return `${channelLabel.split(' · ')[0]} ${playerCount}명`;
}

function verdict(r: FrameReport): { text: string; good: boolean } {
  if (r.locked30) return { text: '화면이 30fps로 묶여 있어요', good: false };
  if (r.fps >= 58 && r.late60 < 0.02) return { text: '60fps가 잘 나와요', good: true };
  if (r.fps >= 55) return { text: '거의 60fps인데 가끔 끊겨요', good: false };
  return { text: '60fps가 안 나와요', good: false };
}

const percent = (v: number) => `${(v * 100).toFixed(1)}%`;
const stepName = (q: QualityMark) => `${q.tier} ×${q.ratio}`;
const stepSize = (q: QualityMark) => `${stepName(q)} (${q.width}×${q.height})`;

/** 주소에 ?measure가 있을 때만 불러온다. 노는 동안 1분을 재고 결과를 카드 한 장으로 보인다. 아무 데도 보내지 않는다 */
export default function MeasureCard() {
  const [result, setResult] = useState<Result | null>(null);
  const [closed, setClosed] = useState(false);
  const label = useRef<HTMLSpanElement>(null);
  const stop = useRef<(() => void) | null>(null);

  const start = useCallback(async () => {
    const stage = await getStage();
    const { engine } = stage;
    stop.current?.();
    stop.current = recordFrames(
      engine,
      SECONDS,
      (second, fps) => {
        if (label.current)
          label.current.textContent = `${fps} FPS · 재는 중 ${second}/${SECONDS}초`;
      },
      (report) => setResult({ ...report, place: placeName(), qualityFixed: stage.qualityFixed }),
    );
  }, []);
  useEffect(() => {
    // 3D를 못 쓰는 기기의 안내는 3D가 필요한 화면이 한다
    start().catch(() => undefined);
    return () => stop.current?.();
  }, [start]);

  if (closed) return null;
  if (!result)
    return (
      <span
        ref={label}
        className="pointer-events-none absolute top-(--safe-top) left-1/2 z-(--z-hud) -translate-x-1/2 rounded-b-chip bg-glass-strong px-1.5 pt-px text-[10px] leading-[11px] font-semibold whitespace-nowrap text-accent tabular-nums"
      >
        마을에 들어가면 {SECONDS}초 동안 재요
      </span>
    );

  const { text, good } = verdict(result);
  const slower = result.last < result.first * 0.95;
  const from = result.quality[0];
  const to = result.quality.at(-1);
  const changes = result.quality.slice(1);
  return (
    <div
      data-ui
      role="dialog"
      aria-label="성능 측정 결과"
      className="safe-top safe-right safe-bottom safe-left absolute inset-0 z-(--z-dialog) flex bg-panel"
    >
      <div className="m-auto flex w-full max-w-3xl flex-col gap-2 px-4 py-2">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <h2 className={cn('text-title font-extrabold', good ? 'text-good' : 'text-hot')}>
              {text}
            </h2>
            <p className="text-caption text-fg-dim">
              {result.place} · {Math.round(result.seconds)}초 · {new Date().toLocaleString('ko-KR')}
            </p>
          </div>
          <GameButton
            size="sm"
            variant="secondary"
            onClick={() => {
              setResult(null);
              void start();
            }}
          >
            다시 재기
          </GameButton>
          <GameButton size="sm" variant="secondary" onClick={() => setClosed(true)}>
            닫기
          </GameButton>
        </div>
        <dl className="grid grid-cols-4 gap-2">
          <Stat name="평균" value={`${result.fps.toFixed(1)} FPS`} />
          <Stat name="느린 1% 프레임" value={`${result.slow1.toFixed(1)}ms`} />
          <Stat name="16.7ms 넘김" value={percent(result.late60)} />
          <Stat name="33ms 넘김" value={percent(result.late30)} />
        </dl>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 rounded-ui border border-line bg-panel-item px-3 py-1.5 text-caption">
          <Row name="앞 1/3 → 뒤 1/3">
            {result.first.toFixed(1)} → {result.last.toFixed(1)} FPS{' '}
            {slower ? '(갈수록 느려져요. 발열일 수 있어요)' : '(끝까지 비슷해요)'}
          </Row>
          <Row name="화질 시작 → 끝">
            {result.qualityFixed ? '고정' : '자동'} · {from && stepSize(from)} →{' '}
            {to && stepSize(to)}
          </Row>
          <Row name="화질이 바뀐 때">
            {changes.length === 0
              ? '없음'
              : `${changes.length > MAX_CHANGES ? `모두 ${changes.length}번, 마지막 ` : ''}${changes
                  .slice(-MAX_CHANGES)
                  .map((q) => `${Math.round(q.at)}초 ${stepName(q)}`)
                  .join(', ')}`}
          </Row>
          <Row name="가장 긴 멈춤">
            {Math.round(result.longest)}ms ({Math.round(result.longestAt)}초)
          </Row>
          <Row name="스크립트 시간">
            보통 {result.script.toFixed(1)}ms, 느린 5%는 {result.script95.toFixed(1)}ms 이상
          </Row>
          <Row name="GPU · 화면">
            {result.gpu} · {window.innerWidth}×{window.innerHeight} @{window.devicePixelRatio}
          </Row>
        </dl>
        <p
          className={cn(
            'text-caption break-keep',
            result.locked30 ? 'font-extrabold text-accent' : 'text-fg-dim',
          )}
        >
          아이폰 저전력 모드나 배터리 절약 모드에서는 30fps로 묶여요. 끄고 다시 재 주세요.
        </p>
        <p className="text-caption break-keep text-fg-mute">
          시계 오차를 빼려고 20ms와 36ms부터 넘긴 것으로 세요. 이 화면을 캡처해서 보내 주세요.
          결과는 어디에도 전송되지 않아요.
        </p>
      </div>
    </div>
  );
}

function Stat({ name, value }: { name: string; value: string }) {
  return (
    <div className="rounded-ui border border-line bg-panel-item px-3 py-1.5">
      <dt className="text-caption text-fg-dim">{name}</dt>
      <dd className="text-title font-extrabold tabular-nums">{value}</dd>
    </div>
  );
}

function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <dt className="whitespace-nowrap text-fg-dim">{name}</dt>
      <dd className="min-w-0 break-words tabular-nums">{children}</dd>
    </>
  );
}
