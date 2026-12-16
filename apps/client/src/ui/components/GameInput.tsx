import type { ComponentProps } from 'react';
import { cn } from '@/ui/cn';

// iOS 사파리는 16px보다 작은 글자의 입력창에 포커스하면 화면을 확대하므로 16px(text-input)로 둔다
export function GameInput({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input
      className={cn(
        'h-12 w-full min-w-0 rounded-ui border border-line bg-panel-item px-3 text-input font-semibold text-fg',
        'outline-none placeholder:font-medium placeholder:text-fg-mute',
        'focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/40',
        'aria-invalid:border-danger aria-invalid:bg-danger/10 disabled:text-fg-mute',
        className,
      )}
      {...props}
    />
  );
}
