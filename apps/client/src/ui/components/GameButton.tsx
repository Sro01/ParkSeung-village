import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { cn } from '@/ui/cn';

const gameButton = cva(
  [
    'game-press inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-2',
    'rounded-game border-3 border-ink font-extrabold tracking-tight whitespace-nowrap',
    'outline-none focus-visible:ring-4 focus-visible:ring-accent',
    'disabled:cursor-not-allowed disabled:opacity-50',
    '[&_svg]:size-[1.15em] [&_svg]:shrink-0',
  ],
  {
    variants: {
      variant: {
        primary: 'bg-primary text-white text-shadow-game [--press-color:var(--color-primary-deep)]',
        secondary: 'bg-secondary text-ink [--press-color:var(--color-secondary-deep)]',
        danger: 'bg-danger text-white text-shadow-game [--press-color:var(--color-danger-deep)]',
      },
      size: {
        md: 'h-12 px-5 text-lg',
        lg: 'h-16 px-8 text-2xl',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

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
