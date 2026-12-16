import { XIcon } from 'lucide-react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/ui/cn';
import { IconButton } from '@/ui/components/IconButton';

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

/** 가운데 확인 대화상자(폭 ≤ 30rem). 3D 위에 잠깐 뜨는 패널은 Sheet를 쓴다 */
export function DialogContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: ComponentProps<typeof DialogPrimitive.Content> & { showCloseButton?: boolean }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-(--z-dialog) animate-fade-in bg-scrim" />
      <DialogPrimitive.Content
        data-ui
        className={cn(
          'fixed top-1/2 left-1/2 z-(--z-dialog) flex -translate-x-1/2 -translate-y-1/2 flex-col gap-3',
          'w-[min(30rem,calc(var(--app-w,100vw)-var(--safe-left)-var(--safe-right)-2rem))]',
          'max-h-[calc(var(--app-h,100dvh)-var(--safe-top)-var(--safe-bottom)-1.5rem)]',
          'touch-pan-y overflow-y-auto overscroll-contain',
          'legacy-on-dark animate-fade-in rounded-panel border border-line bg-panel p-5 text-body text-fg shadow-sheet outline-none',
          className,
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close asChild>
            <IconButton label="닫기" variant="ghost" className="absolute top-2 right-2">
              <XIcon />
            </IconButton>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function DialogHeader({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('flex flex-col gap-1 pr-12', className)} {...props} />;
}

export function DialogFooter({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('mt-1 flex flex-wrap justify-end gap-3', className)} {...props} />;
}

export function DialogTitle({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) {
  return <DialogPrimitive.Title className={cn('text-title font-extrabold', className)} {...props} />;
}

export function DialogDescription({
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      className={cn('text-body font-medium text-fg-dim', className)}
      {...props}
    />
  );
}
