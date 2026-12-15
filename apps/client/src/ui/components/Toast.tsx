import { Toaster } from '@/ui/shadcn/sonner';

export { toast } from 'sonner';

const safeOffset = {
  top: 'calc(var(--safe-top) + 12px)',
  right: 'calc(var(--safe-right) + 12px)',
  bottom: 'calc(var(--safe-bottom) + 12px)',
  left: 'calc(var(--safe-left) + 12px)',
};

export function GameToaster() {
  return (
    <Toaster
      position="top-center"
      offset={safeOffset}
      mobileOffset={safeOffset}
      visibleToasts={3}
      duration={2500}
    />
  );
}
