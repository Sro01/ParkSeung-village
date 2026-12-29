import {
  Armchair,
  ArrowLeftRight,
  BedDouble,
  Coffee,
  DoorOpen,
  Flame,
  Gamepad2,
  Ghost,
  Gift,
  House,
  Paintbrush,
  Power,
} from 'lucide-react';
import { useCallback, useId, type CSSProperties } from 'react';
import { useActTarget, useFloatsCovered } from '@/store/cat';
import { pressFloat, registerFloatEl, useSandboxHud, type FloatAction } from '@/store/hud';
import { cn } from '@/ui/cn';
import { IconButton } from '@/ui/components/IconButton';
import { KeyHint } from '@/ui/components/KeyHint';

const ICONS: Record<Exclude<FloatAction['kind'], 'treat'>, typeof Power> = {
  sit: Armchair,
  lie: BedDouble,
  swing: ArrowLeftRight,
  switchOn: Power,
  switchOff: Power,
  portal: DoorOpen,
  house: House,
  minigame: Gamepad2,
  clone: Ghost,
  statue: Gift,
  snowman: Paintbrush,
};
const TREAT_ICONS = { marshmallow: Flame, cocoa: Coffee } as const;

// 씬이 자리를 잡아 주기 전에는 화면 밖에 둔다. 값이 늘 같아야 다시 그릴 때 씬이 쓴 위치를 덮지 않는다
const OFFSCREEN: CSSProperties = { transform: 'translate3d(-200vw, 0, 0)' };

/** 물건·장소 위에 뜨는 버튼. 위치는 씬이 걸어 둔 요소의 transform으로 직접 옮긴다(뷰포트 px) */
export function FloatActions() {
  const floats = useSandboxHud((s) => s.floats);
  const actTarget = useActTarget();
  if (useFloatsCovered()) return null;
  return floats.map((float) => (
    <FloatButton key={float.key} float={float} onKey={float.key === actTarget} />
  ));
}

function FloatButton({ float, onKey }: { float: FloatAction; onKey: boolean }) {
  const { key, label, text, disabled, hint } = float;
  const hintId = useId();
  const ref = useCallback((el: HTMLDivElement | null) => registerFloatEl(key, el), [key]);
  const Icon = float.kind === 'treat' ? TREAT_ICONS[float.target] : ICONS[float.kind];
  return (
    <div ref={ref} className="fixed top-0 left-0" style={OFFSCREEN}>
      <IconButton
        data-ui
        data-drag-through
        data-coin-source={float.kind === 'statue' ? 'statue' : undefined}
        label={label}
        aria-describedby={hint ? hintId : undefined}
        disabled={disabled}
        // 보이는 것보다 넓게, 어느 쪽이든 44px까지 눌린다. 막힌 버튼 위에서 시작한 끌기는 뒤의 화면이 받는다
        className={cn(
          'pointer-events-auto relative min-h-0 min-w-0 animate-fade-in rounded-full border-0 bg-glass-strong before:absolute disabled:pointer-events-none',
          text
            ? 'h-7.5 w-auto gap-1.5 px-3 text-body before:inset-x-0 before:-inset-y-1.75 [&_svg]:size-4'
            : 'size-8 before:-inset-1.5 [&_svg]:size-4.5',
        )}
        onClick={() => pressFloat(key)}
      >
        <Icon aria-hidden />
        {text}
        {onKey && <KeyHint>E</KeyHint>}
      </IconButton>
      {/* 버튼 크기에 들지 않아 까닭이 붙어도 버튼이 움직이지 않는다. 놓을 쪽은 씬이 고른다 */}
      {hint && (
        <p
          id={hintId}
          data-float-tip
          className="absolute top-0 left-0 w-max max-w-56 rounded-ui bg-glass-strong px-2 py-1 text-center text-caption font-semibold break-keep text-fg"
          style={OFFSCREEN}
        >
          {hint}
        </p>
      )}
    </div>
  );
}
