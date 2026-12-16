import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { cn } from '@/ui/cn';

/** 모든 버튼의 바탕(44px 하한·눌림·키보드 포커스·비활성). IconButton·ListRow도 같은 값을 쓴다 */
export const BUTTON_BASE = [
  'press focus-ring inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-2',
  'rounded-ui font-semibold whitespace-nowrap select-none',
  'disabled:cursor-not-allowed disabled:saturate-0 disabled:text-fg-mute',
  '[&_svg]:shrink-0',
];

const gameButton = cva(BUTTON_BASE, {
  variants: {
    variant: {
      // 주 행동: 한 화면에 하나. 블록 느낌의 아래 두께는 여기에만 남긴다
      primary:
        'bg-accent text-on-accent font-extrabold shadow-block disabled:bg-panel-item disabled:shadow-none',
      secondary: 'border border-line bg-panel-item text-fg hover:bg-panel-hover',
      hud: 'border border-line bg-glass text-fg active:bg-glass-strong',
      ghost: 'bg-transparent text-fg hover:bg-fg/10',
      danger: 'border border-danger/45 bg-danger/15 text-danger hover:bg-danger/25',
    },
    size: {
      sm: 'h-11 px-3 text-body [&_svg]:size-5',
      md: 'h-12 px-4 text-body [&_svg]:size-5',
      lg: 'h-14 px-6 text-title [&_svg]:size-6',
      icon: 'size-11 p-0 [&_svg]:size-5',
    },
  },
  defaultVariants: { variant: 'primary', size: 'md' },
});

export type GameButtonProps = ComponentProps<'button'> & VariantProps<typeof gameButton>;

export function GameButton({
  variant,
  size,
  className,
  type = 'button',
  ...props
}: GameButtonProps) {
  return <button type={type} className={cn(gameButton({ variant, size }), className)} {...props} />;
}
