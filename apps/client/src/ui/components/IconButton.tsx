import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { cn } from '@/ui/cn';
import { Badge } from './Badge';
import { BUTTON_BASE } from './GameButton';

const iconButton = cva([...BUTTON_BASE, 'relative size-11 p-0 [&_svg]:size-5'], {
  variants: {
    variant: {
      hud: 'border border-line bg-glass text-fg active:bg-glass-strong aria-expanded:bg-glass-strong',
      ghost: 'bg-transparent text-fg hover:bg-fg/10',
      solid: 'border border-line bg-panel-item text-fg hover:bg-panel-hover',
    },
  },
  defaultVariants: { variant: 'hud' },
});

export type IconButtonProps = Omit<ComponentProps<'button'>, 'aria-label'> &
  VariantProps<typeof iconButton> & {
    /** 접근성 이름(글자 없는 버튼이라 필수) */
    label: string;
    /** 오른쪽 위 알림 점 */
    badge?: boolean;
  };

/** 44px 아이콘 버튼. 아이콘(lucide)은 children으로 넣는다 */
export function IconButton({
  label,
  badge = false,
  variant,
  className,
  type = 'button',
  children,
  ...props
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      className={cn(iconButton({ variant }), className)}
      {...props}
    >
      {children}
      {badge && <Badge className="absolute top-1.5 right-1.5" />}
    </button>
  );
}
