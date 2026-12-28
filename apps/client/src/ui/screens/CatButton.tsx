import { Cat, Fish, Hand, LoaderCircle } from 'lucide-react';
import { pressCatButton, useCatStore, useFloatsCovered } from '@/store/cat';
import type { CatAction } from '@/store/catFlow';
import { useSandboxHud } from '@/store/hud';
import { FanButton } from './FanButton';

const ICONS: Record<CatAction['kind'], typeof Cat> = { menu: Cat, giveBugeo: Fish, patMash: Hand };
const COMING = '이장님이 오는 중…';

/** 부채꼴 왼쪽 씅질이 버튼: 메뉴, 쫓기거나 요구받으면 북어 드리기와 궁디팡팡. 부른 뒤에는 씅질이가 닿을 때까지 기다림 표시 */
export function CatButton() {
  const action = useCatStore((s) => s.catAction);
  const pending = useCatStore((s) => s.pending !== null);
  const chased = useCatStore((s) => s.status.chased);
  const alone = useSandboxHud((s) => s.action === null);
  const covered = useFloatsCovered();
  // 쫓길 때는 씅질이가 이미 곁에 있어 바로 답이 온다
  const coming = pending && !chased;
  if (covered || (!action && !coming)) return null;
  const Icon = coming || !action ? LoaderCircle : ICONS[action.kind];
  const tip = coming ? COMING : action?.hint;
  return (
    <>
      {tip && (
        <div className="fan-slot absolute size-(--fan-size) [--fan-at:var(--fan-left)]">
          <p
            role="status"
            className="absolute top-1/2 right-full mr-2 w-max max-w-56 -translate-y-1/2 rounded-ui bg-glass-strong px-2 py-1 text-center text-caption font-semibold break-keep text-fg"
          >
            {tip}
          </p>
        </div>
      )}
      <FanButton
        slot="left"
        label={coming || !action ? COMING : action.label}
        accent
        // E는 큰 행동 버튼이 있으면 메뉴보다 그것을 먼저 누른다
        keyHint={action && (action.kind !== 'menu' || alone) ? 'E' : undefined}
        disabled={pending || action?.disabled}
        onClick={pressCatButton}
      >
        <Icon aria-hidden className={coming ? 'animate-spin' : undefined} />
      </FanButton>
    </>
  );
}
