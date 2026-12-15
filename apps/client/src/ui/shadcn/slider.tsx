import { Slider as SliderPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/ui/cn';

export function Slider({
  className,
  defaultValue,
  value,
  min = 0,
  max = 100,
  ...props
}: ComponentProps<typeof SliderPrimitive.Root>) {
  const thumbs = (value ?? defaultValue ?? [min]).length;
  return (
    <SliderPrimitive.Root
      className={cn(
        'relative flex h-11 w-full cursor-pointer touch-none items-center select-none data-[disabled]:opacity-50',
        className,
      )}
      defaultValue={defaultValue}
      value={value}
      min={min}
      max={max}
      {...props}
    >
      <SliderPrimitive.Track className="relative h-4 grow overflow-hidden rounded-full border-3 border-ink bg-paper-deep">
        <SliderPrimitive.Range className="absolute h-full bg-grass" />
      </SliderPrimitive.Track>
      {Array.from({ length: thumbs }, (_, i) => (
        <SliderPrimitive.Thumb
          key={i}
          className="block size-8 rounded-full border-3 border-ink bg-secondary shadow-[0_3px_0_0_var(--color-ink)] outline-none focus-visible:ring-4 focus-visible:ring-accent"
        />
      ))}
    </SliderPrimitive.Root>
  );
}
