import { Armchair, ArrowLeftRight, BedDouble, Cat, Power } from 'lucide-react';
import { useCallback, type CSSProperties } from 'react';
import { useCatStore, useFloatsCovered } from '@/store/cat';
import { pressFloat, registerFloatEl, useSandboxHud, type FloatAction } from '@/store/hud';
import { GameButton } from '@/ui/components/GameButton';

const ICONS: Record<FloatAction['kind'], typeof Power> = {
  sit: Armchair,
  lie: BedDouble,
  swing: ArrowLeftRight,
  switchOn: Power,
  switchOff: Power,
  cat: Cat,
};

// 씬이 자리를 잡아 주기 전에는 화면 밖에 둔다. 값이 늘 같아야 다시 그릴 때 씬이 쓴 위치를 덮지 않는다
const OFFSCREEN: CSSProperties = { transform: 'translate3d(-200vw, 0, 0)' };

/** 가구·소품·씅질이 위에 뜨는 버튼. 위치는 씬이 걸어 둔 요소의 transform으로 직접 옮긴다(뷰포트 px) */
export function FloatActions() {
  const floats = useSandboxHud((s) => s.floats);
  if (useFloatsCovered()) return null;
  return floats.map((float) => <FloatButton key={float.key} float={float} />);
}

function FloatButton({ float }: { float: FloatAction }) {
  const { key, kind, label } = float;
  const ref = useCallback((el: HTMLDivElement | null) => registerFloatEl(key, el), [key]);
  const Icon = ICONS[kind];
  const coming = useCatStore((s) => kind === 'cat' && s.pending !== null);
  return (
    <div ref={ref} className="fixed top-0 left-0" style={OFFSCREEN}>
      <GameButton
        data-ui
        data-drag-through
        variant="hud"
        size="sm"
        disabled={coming}
        className="pointer-events-auto animate-fade-in border-line-strong bg-glass-strong shadow-sheet"
        onClick={() => pressFloat(key)}
      >
        <Icon aria-hidden />
        {coming ? '오는 중…' : label}
      </GameButton>
    </div>
  );
}
