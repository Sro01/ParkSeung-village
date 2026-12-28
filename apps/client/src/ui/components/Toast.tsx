import type { CSSProperties } from 'react';
import { Toaster } from '@/ui/shadcn/sonner';

export { toast } from 'sonner';

const safeOffset = {
  top: 'calc(var(--safe-top) + var(--edge))',
  right: 'calc(var(--safe-right) + var(--edge))',
  // 키보드가 올라오면 보이는 영역(--app-h) 아래끝에 맞춘다
  bottom: 'calc(100dvh - var(--app-h, 100dvh) + var(--safe-bottom) + var(--edge))',
  left: 'calc(var(--safe-left) + var(--edge))',
};

/** 기본은 위 가운데(마을 안내만 아래 가운데), 자리마다 한 번에 하나, 2.5초 */
export function GameToaster() {
  return (
    <Toaster
      position="top-center"
      offset={safeOffset}
      mobileOffset={safeOffset}
      visibleToasts={1}
      duration={2500}
      style={
        {
          zIndex: 'var(--z-toast)',
          // 노치가 있는 낮은 폰에서도 아래 가운데 안내가 부채꼴에 닿지 않게 줄인다
          '--width': 'min(356px, calc(100vw - 2 * (var(--safe-right) + var(--fan-extent) + 8px)))',
        } as CSSProperties
      }
    />
  );
}
