import type { ComponentProps } from 'react';
import { cn } from '@/ui/cn';

// iOS 사파리는 16px보다 작은 글자의 입력창에 포커스하면 화면을 확대하므로 18px로 둔다
export function GameInput({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input
      className={cn(
        'h-12 w-full min-w-0 rounded-game border-3 border-ink bg-secondary px-3 text-lg font-extrabold text-ink',
        'outline-none placeholder:font-bold placeholder:text-ink/35 focus-visible:ring-4 focus-visible:ring-accent',
        'aria-invalid:border-danger-deep aria-invalid:bg-danger/10 disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}
