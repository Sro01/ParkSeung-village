import { Toaster } from '@/ui/shadcn/sonner';

export { toast } from 'sonner';

const safeOffset = {
  top: 'calc(var(--safe-top) + var(--edge))',
  right: 'calc(var(--safe-right) + var(--edge))',
  bottom: 'calc(var(--safe-bottom) + var(--edge))',
  left: 'calc(var(--safe-left) + var(--edge))',
};

/** 위 가운데, 한 번에 하나, 2.5초 */
export function GameToaster() {
  return (
    <Toaster
      position="top-center"
      offset={safeOffset}
      mobileOffset={safeOffset}
      visibleToasts={1}
      duration={2500}
      style={{ zIndex: 'var(--z-toast)' }}
    />
  );
}
