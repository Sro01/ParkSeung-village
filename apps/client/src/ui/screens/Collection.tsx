import { BODY_PARTS, type BodyPart } from '@psv/shared';
import { X } from 'lucide-react';
import { useProgressStore } from '@/store/progress';
import { usePrefsStore } from '@/store/prefs';
import { useSessionStore } from '@/store/session';
import { cn } from '@/ui/cn';
import { BUTTON_BASE } from '@/ui/components/GameButton';
import { IconButton } from '@/ui/components/IconButton';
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

/** 마르지엘라식 흰 실 네 땀: 어두운 천 조각의 네 모서리에 흰 실로 한 땀씩 ×로 뜬다 */
function Stitches({ className }: { className?: string }) {
  const corners = [
    [12, 12],
    [36, 12],
    [12, 36],
    [36, 36],
  ] as const;
  return (
    <svg viewBox="0 0 48 48" aria-hidden className={cn('size-12 shrink-0', className)}>
      <rect
        x="1.5"
        y="1.5"
        width="45"
        height="45"
        rx="8"
        fill="#12141f"
        stroke="#fff"
        strokeOpacity="0.16"
      />
      {corners.map(([x, y]) => (
        <path
          key={`${x}-${y}`}
          d={`M${x - 4.5} ${y - 4.5}L${x + 4.5} ${y + 4.5}M${x + 4.5} ${y - 4.5}L${x - 4.5} ${y + 4.5}`}
          stroke="#fff"
          strokeWidth="2.6"
          strokeLinecap="round"
          fill="none"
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
        'flex min-w-0 items-center gap-3 rounded-ui p-2 pr-3',
        got ? 'bg-panel-item' : 'bg-panel-item/50',
      )}
    >
      <Stitches className={got ? undefined : 'opacity-30'} />
      <div className="min-w-0">
        <p className={cn('text-body font-extrabold', !got && 'text-fg-dim')}>
          {got ? info.name : '???'}
        </p>
        <p className="text-body font-medium text-fg-dim">{got ? '자국을 얻었어요' : info.hint}</p>
      </div>
      <span className="sr-only">{got ? `${info.name} 얻음` : `${info.name} 아직`}</span>
    </li>
  );
}

/** 자국 도감: 어디서든 `useSessionStore.getState().openCollection()`으로 연다 */
export function Collection() {
  const close = useSessionStore((s) => s.closeCollection);
  const marks = useProgressStore((s) => s.progress?.biteMarks);
  const show = usePrefsStore((s) => s.showBiteMarks);
  const setPref = usePrefsStore((s) => s.set);
  const gotCount = BODY_PARTS.filter((p) => marks?.includes(p)).length;

  return (
    <div className="flex h-full items-center justify-center p-(--edge)">
      <Panel
        data-ui
        aria-label="자국 도감"
        className="max-h-full min-h-0 w-full max-w-3xl gap-2 p-3"
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="text-title font-extrabold">자국 도감</h2>
          <p className="text-body text-fg-dim">
            모은 자국{' '}
            <span aria-label={`다섯 곳 중 ${gotCount}곳`} className="font-extrabold text-fg">
              {gotCount}/{BODY_PARTS.length}
            </span>
          </p>
          <button
            type="button"
            role="switch"
            aria-checked={show}
            onClick={() => setPref('showBiteMarks', !show)}
            className={cn(...BUTTON_BASE, 'ml-auto gap-2.5 px-2 text-body hover:bg-fg/8')}
          >
            <span
              aria-hidden
              className={cn(
                'flex h-6 w-10 items-center rounded-full p-0.5 transition-colors',
                show ? 'justify-end bg-accent' : 'justify-start bg-fg/20',
              )}
            >
              <span className="size-5 rounded-full bg-fg shadow-sm" />
            </span>
            내 캐릭터에 자국 보이기
          </button>
          <IconButton label="닫기" variant="ghost" onClick={close}>
            <X aria-hidden />
          </IconButton>
        </div>
        <ul className="grid min-h-0 grid-cols-2 gap-2 overflow-y-auto overscroll-contain touch-pan-y">
          {BODY_PARTS.map((part) => (
            <PartCard key={part} part={part} got={marks?.includes(part) ?? false} />
          ))}
        </ul>
      </Panel>
    </div>
  );
}
