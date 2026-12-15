import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/ui/cn';

export type PanelProps = Omit<ComponentProps<'section'>, 'title'> & {
  title?: ReactNode;
};

export function Panel({ title, className, children, ...props }: PanelProps) {
  return (
    <section
      className={cn(
        'relative flex flex-col gap-3 rounded-game-lg border-4 border-ink bg-paper p-4 text-ink',
        'shadow-[0_6px_0_0_var(--color-ink)]',
        title !== undefined && 'pt-7',
        className,
      )}
      {...props}
    >
      {title !== undefined && (
        <h2 className="absolute -top-5 left-1/2 -translate-x-1/2 rounded-game border-3 border-ink bg-accent px-4 py-1 text-lg font-extrabold whitespace-nowrap shadow-[0_3px_0_0_var(--color-ink)]">
          {title}
        </h2>
      )}
      {children}
    </section>
  );
}
