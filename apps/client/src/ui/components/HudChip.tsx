import type { ComponentProps } from 'react';
import { cn } from '@/ui/cn';

/**
 * 3D 위의 표시 전용 반투명 칩(높이 32px). 누르지 않으므로 44px 규칙에서 빠진다.
 * 여러 값을 한 칩에 담을 때는 `HudChipSep`으로 나눈다.
 */
export function HudChip({ className, ...props }: ComponentProps<'p'>) {
  return (
    <p
      className={cn(
        'flex h-8 items-center gap-1.5 rounded-ui border border-line bg-glass px-2.5 text-caption font-semibold whitespace-nowrap text-fg text-shadow-scene',
        '[&_svg]:size-3.5 [&_svg]:shrink-0',
        className,
      )}
      {...props}
    />
  );
}

export function HudChipSep() {
  return <span aria-hidden className="mx-0.5 h-3 w-px bg-line-strong" />;
}
