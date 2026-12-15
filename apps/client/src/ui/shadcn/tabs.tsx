import { Tabs as TabsPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/ui/cn';

export function Tabs({ className, ...props }: ComponentProps<typeof TabsPrimitive.Root>) {
  return <TabsPrimitive.Root className={cn('flex flex-col gap-3', className)} {...props} />;
}

export function TabsList({ className, ...props }: ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      className={cn(
        'inline-flex w-fit gap-1 rounded-game border-3 border-ink bg-paper-deep p-1',
        className,
      )}
      {...props}
    />
  );
}

export function TabsTrigger({ className, ...props }: ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        'min-h-11 min-w-11 cursor-pointer rounded-[0.7rem] border-3 border-transparent px-4 text-base font-extrabold text-ink/60',
        'outline-none focus-visible:ring-4 focus-visible:ring-accent disabled:opacity-50',
        'data-[state=active]:border-ink data-[state=active]:bg-accent data-[state=active]:text-ink',
        'data-[state=active]:shadow-[0_3px_0_0_var(--color-accent-deep)]',
        className,
      )}
      {...props}
    />
  );
}

export function TabsContent({ className, ...props }: ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content className={cn('outline-none', className)} {...props} />;
}
