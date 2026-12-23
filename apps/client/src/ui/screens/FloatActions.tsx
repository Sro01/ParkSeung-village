import { Armchair, ArrowLeftRight, BedDouble, Power } from 'lucide-react';
import { useCallback, type CSSProperties } from 'react';
import { useCatStore } from '@/store/cat';
import { useHomeStore } from '@/store/home';
import { pressFloat, registerFloatEl, useSandboxHud, type FloatAction } from '@/store/hud';
import { useRoomStore } from '@/store/room';
import { useSessionStore } from '@/store/session';
import { GameButton } from '@/ui/components/GameButton';

const ICONS: Record<FloatAction['kind'], typeof Power> = {
  sit: Armchair,
  lie: BedDouble,
  swing: ArrowLeftRight,
  switchOn: Power,
  switchOff: Power,
};

// 씬이 자리를 잡아 주기 전에는 화면 밖에 둔다. 값이 늘 같아야 다시 그릴 때 씬이 쓴 위치를 덮지 않는다
const OFFSCREEN: CSSProperties = { transform: 'translate3d(-200vw, 0, 0)' };

/** 가구·소품 위에 뜨는 버튼. 위치는 씬이 걸어 둔 요소의 transform으로 직접 옮긴다(뷰포트 px) */
export function FloatActions() {
  const floats = useSandboxHud((s) => s.floats);
  const covered = useSandboxHud(
    (s) =>
      s.scene !== 'ready' ||
      s.travel !== null ||
      s.menuOpen ||
      s.chatOpen ||
      s.villageOpen ||
      s.playerMenu !== null,
  );
  const cat = useCatStore((s) => s.menuOpen || s.patMash !== null);
  const home = useHomeStore((s) => s.shopOpen || s.doorOpen);
  const settings = useSessionStore((s) => s.settingsOpen);
  const offline = useRoomStore((s) => s.status !== 'connected');
  if (covered || cat || home || settings || offline) return null;
  return floats.map((float) => <FloatButton key={float.key} float={float} />);
}

function FloatButton({ float }: { float: FloatAction }) {
  const { key, kind, label } = float;
  const ref = useCallback((el: HTMLDivElement | null) => registerFloatEl(key, el), [key]);
  const Icon = ICONS[kind];
  return (
    <div ref={ref} className="fixed top-0 left-0" style={OFFSCREEN}>
      <GameButton
        data-ui
        variant="hud"
        size="sm"
        className="pointer-events-auto animate-fade-in border-line-strong bg-glass-strong shadow-sheet"
        onClick={() => pressFloat(key)}
      >
        <Icon aria-hidden />
        {label}
      </GameButton>
    </div>
  );
}
