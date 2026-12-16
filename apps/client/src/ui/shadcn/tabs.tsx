import { Tabs as TabsPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/ui/cn';

export function Tabs({ className, ...props }: ComponentProps<typeof TabsPrimitive.Root>) {
  return <TabsPrimitive.Root className={cn('flex flex-col gap-3', className)} {...props} />;
}

export function TabsList({ className, ...props }: ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      className={cn('inline-flex w-fit gap-1 rounded-ui bg-fg/8 p-1', className)}
      {...props}
    />
  );
}

/** 선택된 탭은 밝은 판 + 아래 노란 줄. 높이 44px */
export function TabsTrigger({ className, ...props }: ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        'press focus-ring min-h-11 min-w-11 cursor-pointer rounded-[8px] px-4 text-body font-semibold text-fg-dim',
        'disabled:cursor-not-allowed disabled:text-fg-mute',
        'data-[state=active]:bg-fg/14 data-[state=active]:text-fg',
        'data-[state=active]:shadow-[inset_0_-2px_0_0_var(--color-accent)]',
        className,
      )}
      {...props}
    />
  );
}

export function TabsContent({ className, ...props }: ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content className={cn('outline-none', className)} {...props} />;
}
