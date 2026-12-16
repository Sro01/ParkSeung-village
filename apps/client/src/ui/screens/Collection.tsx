import { BODY_PARTS, type BodyPart } from '@psv/shared';
import { X } from 'lucide-react';
import { useProgressStore } from '@/store/progress';
import { usePrefsStore } from '@/store/prefs';
import { useSessionStore } from '@/store/session';
import { cn } from '@/ui/cn';
import { GameButton } from '@/ui/components/GameButton';
import { Panel } from '@/ui/components/Panel';

interface BodyPartInfo {
  name: string;
  /** 옷장 경고 문구에서 좌우를 합쳐 부르는 이름 */
  group: string;
  hint: string;
}

const ARM_HINT = '반팔을 입고 이장님 기분이 나쁜 날 만지면…';
const LEG_HINT = '반바지나 치마를 입고 이장님 기분이 나쁜 날 만지면…';

/** 새 부위가 생기면 여기가 타입 오류로 알려 준다 */
export const BODY_PART_INFO: Record<BodyPart, BodyPartInfo> = {
  leftArm: { name: '왼팔', group: '팔', hint: ARM_HINT },
  rightArm: { name: '오른팔', group: '팔', hint: ARM_HINT },
  leftLeg: { name: '왼다리', group: '다리', hint: LEG_HINT },
  rightLeg: { name: '오른다리', group: '다리', hint: LEG_HINT },
  neck: { name: '목', group: '목', hint: '브이넥' },
};

/** 마르지엘라식 흰 실 네 땀: 어두운 바탕에 솔기 하나를 가로지르는 짧은 흰 땀 넷 */
function Stitches({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden className={cn('size-14', className)}>
      <rect x="2" y="2" width="44" height="44" rx="7" fill="#1d1a2f" />
      <line
        x1="7"
        y1="24"
        x2="41"
        y2="24"
        stroke="#fff"
        strokeWidth="1.6"
        strokeLinecap="round"
        opacity="0.55"
      />
      {[11.5, 19.5, 27.5, 35.5].map((x) => (
        <line
          key={x}
          x1={x}
          y1="14"
          x2={x}
          y2="34"
          stroke="#fff"
          strokeWidth="3.4"
          strokeLinecap="round"
        />
      ))}
    </svg>
  );
}

function PartCard({ part, got }: { part: BodyPart; got: boolean }) {
  const info = BODY_PART_INFO[part];
  return (
    <li
      data-part={part}
      data-got={got}
      className={cn(
        'flex min-w-0 flex-col items-center gap-1 rounded-game border-3 border-ink p-2 text-center',
        got ? 'bg-white' : 'bg-paper-deep/60',
      )}
    >
      {got ? <Stitches /> : <Stitches className="opacity-20 grayscale" />}
      <p className="text-base font-black">{got ? info.name : '???'}</p>
      <p className="text-xs leading-tight font-bold text-ink/70">
        {got ? '자국을 얻었어요' : info.hint}
      </p>
      <span className="sr-only">{got ? `${info.name} 얻음` : `${info.name} 아직`}</span>
    </li>
  );
}

/** 자국 도감: 어디서든 `useSessionStore.getState().openCollection()`으로 연다 */
export function Collection() {
  const close = useSessionStore((s) => s.closeCollection);
  const marks = useProgressStore((s) => s.progress?.biteMarks);
  const show = usePrefsStore((s) => s.showBiteMarks);
  const setShow = usePrefsStore((s) => s.setShowBiteMarks);
  const gotCount = BODY_PARTS.filter((p) => marks?.includes(p)).length;

  return (
    <div className="flex h-full items-center justify-center p-3 pt-6">
      <Panel
        title="자국 도감"
        data-ui
        className="max-h-full min-h-0 w-full max-w-3xl gap-2 bg-paper/95"
      >
        <div className="absolute top-2 right-2">
          <GameButton variant="secondary" className="px-3" onClick={close} aria-label="닫기">
            <X aria-hidden />
          </GameButton>
        </div>
        <p className="pr-14 text-lg font-extrabold">
          모은 자국{' '}
          <span aria-label={`다섯 곳 중 ${gotCount}곳`}>
            {gotCount}/{BODY_PARTS.length}
          </span>
        </p>
        <ul className="grid min-h-0 grid-cols-5 gap-2 overflow-y-auto overscroll-contain touch-pan-y">
          {BODY_PARTS.map((part) => (
            <PartCard key={part} part={part} got={marks?.includes(part) ?? false} />
          ))}
        </ul>
        <button
          type="button"
          role="switch"
          aria-checked={show}
          onClick={() => setShow(!show)}
          className="flex min-h-11 cursor-pointer items-center gap-3 self-start rounded-game border-3 border-ink bg-white px-3 text-base font-extrabold outline-none focus-visible:ring-4 focus-visible:ring-accent"
        >
          <span
            aria-hidden
            className={cn(
              'flex h-6 w-11 items-center rounded-full border-3 border-ink p-0.5 transition-colors',
              show ? 'justify-end bg-grass' : 'justify-start bg-paper-deep',
            )}
          >
            <span className="size-3.5 rounded-full bg-ink" />
          </span>
          내 캐릭터에 자국 보이기
        </button>
      </Panel>
    </div>
  );
}
