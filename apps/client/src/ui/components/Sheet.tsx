import { XIcon } from 'lucide-react';
import { Dialog as SheetPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/ui/cn';
import { IconButton } from './IconButton';

/**
 * 3D 장면 위에 잠깐 여는 판. 가운데를 덮지 않는다.
 * - side="right": 오른쪽 서랍(폭 min(320px, 42%), 높이 전체). 메뉴·목록.
 * - side="bottom": 아래 스트립(높이는 내용대로, 기본 최대 160px). 채팅·씅질이 메뉴.
 * 모달이 아니라 뒤의 조이스틱·카메라가 계속 움직이고, 바깥을 누르거나 Esc·닫기 버튼으로 닫힌다.
 * 열면 첫 버튼으로 포커스가 가고 닫으면 여는 버튼(SheetTrigger)으로 돌아온다.
 */
export function Sheet(props: Omit<ComponentProps<typeof SheetPrimitive.Root>, 'modal'>) {
  return <SheetPrimitive.Root modal={false} {...props} />;
}

export const SheetTrigger = SheetPrimitive.Trigger;
export const SheetClose = SheetPrimitive.Close;

export type SheetContentProps = ComponentProps<typeof SheetPrimitive.Content> & {
  side?: 'right' | 'bottom';
  /** 보이는 제목(서랍 맨 위). 없으면 title을 화면 읽기 전용 이름으로만 쓴다 */
  title: string;
  showTitle?: boolean;
  showCloseButton?: boolean;
};

export function SheetContent({
  side = 'right',
  title,
  showTitle = side === 'right',
  showCloseButton = true,
  className,
  children,
  ...props
}: SheetContentProps) {
  return (
    <SheetPrimitive.Portal>
      <SheetPrimitive.Content
        data-ui
        aria-describedby={undefined}
        className={cn(
          'legacy-on-dark fixed z-(--z-sheet) flex flex-col border border-line bg-panel/94 text-body text-fg shadow-sheet outline-none',
          'touch-pan-y overscroll-contain',
          side === 'right'
            ? [
                'animate-sheet-right top-0 right-0 bottom-0 rounded-l-panel border-r-0',
                'w-[calc(min(320px,calc(var(--app-w,100vw)*0.42))+var(--safe-right))]',
                'pt-[calc(var(--safe-top)+8px)] pr-[calc(var(--safe-right)+8px)] pb-[calc(var(--safe-bottom)+8px)] pl-2',
              ]
            : [
                'animate-sheet-bottom bottom-[calc(var(--safe-bottom)+var(--edge))] left-[calc(var(--safe-left)+var(--edge))] rounded-panel p-2',
                'max-h-40 max-w-[calc(var(--app-w,100vw)-var(--safe-left)-var(--safe-right)-2*var(--edge))]',
              ],
          className,
        )}
        {...props}
      >
        <SheetPrimitive.Title className={showTitle ? 'px-2 pt-1 pr-12 text-title font-extrabold' : 'sr-only'}>
          {title}
        </SheetPrimitive.Title>
        {children}
        {showCloseButton && (
          <SheetPrimitive.Close asChild>
            <IconButton
              label="닫기"
              variant="ghost"
              className={cn(
                'absolute',
                side === 'right'
                  ? 'top-[calc(var(--safe-top)+4px)] right-[calc(var(--safe-right)+4px)]'
                  : 'top-1 right-1',
              )}
            >
              <XIcon />
            </IconButton>
          </SheetPrimitive.Close>
        )}
      </SheetPrimitive.Content>
    </SheetPrimitive.Portal>
  );
}
