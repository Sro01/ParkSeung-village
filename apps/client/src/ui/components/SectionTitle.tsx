import type { ComponentProps } from 'react';
import { cn } from '@/ui/cn';

/** 패널·서랍 안 묶음 제목(caption 12px, 흐린 글자) */
export function SectionTitle({ className, ...props }: ComponentProps<'h3'>) {
  return (
    <h3
      className={cn('px-1 pt-2 pb-1 text-caption font-semibold text-fg-dim', className)}
      {...props}
    />
  );
}
