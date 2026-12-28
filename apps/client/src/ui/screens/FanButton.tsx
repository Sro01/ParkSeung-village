import type { ReactNode } from 'react';
import { cn } from '@/ui/cn';
import { IconButton, type IconButtonProps } from '@/ui/components/IconButton';
import { KeyHint } from '@/ui/components/KeyHint';

const SLOTS = {
  jump: 'right-(--fan-margin) bottom-(--fan-margin) size-(--jump) [&_svg]:size-7',
  left: 'fan-slot [--fan-at:var(--fan-left)]',
  middle: 'fan-slot [--fan-at:var(--fan-middle)]',
  top: 'fan-slot [--fan-at:var(--fan-top)]',
} as const;

export type FanButtonProps = Omit<IconButtonProps, 'variant'> & {
  /** 고정 자리: 점프(꼭짓점)와 그 둘레의 왼쪽 0°, 가운데 52°, 위 104° */
  slot: keyof typeof SLOTS;
  /** 노란 아이콘 */
  accent?: boolean;
  keyHint?: string;
  /** 아래 끝에 걸치는 작은 표시(남은 개수 등). 뜻은 label에도 넣는다 */
  badge?: ReactNode;
};

/** 오른쪽 아래 부채꼴의 원형 버튼. 아이콘(lucide)은 children으로 넣고, 쓸 수 없는 버튼은 그리지 않아 자리를 비운다 */
export function FanButton({
  slot,
  accent = false,
  keyHint,
  badge,
  className,
  children,
  ...props
}: FanButtonProps) {
  return (
    <IconButton
      data-ui
      className={cn(
        'pointer-events-auto absolute size-(--fan-size) rounded-full border-transparent bg-glass-strong aria-disabled:text-fg-mute [&_svg]:size-5.5',
        accent && 'text-accent',
        SLOTS[slot],
        className,
      )}
      {...props}
    >
      {children}
      {badge && (
        <span
          aria-hidden
          className="absolute -bottom-1 left-1/2 flex -translate-x-1/2 gap-0.5 rounded-full bg-panel p-1"
        >
          {badge}
        </span>
      )}
      {keyHint && (
        // 점프의 왼쪽 위 모서리는 가운데 자리 버튼과 겹쳐 아래에 둔다
        <KeyHint
          className={slot === 'jump' ? 'top-auto -bottom-2 left-1/2 -translate-x-1/2' : undefined}
        >
          {keyHint}
        </KeyHint>
      )}
    </IconButton>
  );
}
