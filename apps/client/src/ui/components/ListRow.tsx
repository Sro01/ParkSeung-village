import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/ui/cn';
import { Badge } from './Badge';
import { BUTTON_BASE } from './GameButton';

export type ListRowProps = ComponentProps<'button'> & {
  /** 왼쪽 아이콘(lucide, 24px로 맞춘다) */
  icon?: ReactNode;
  /** 오른쪽 끝 보조 글(가격, "착용 중" 등) */
  trailing?: ReactNode;
  tone?: 'default' | 'danger';
  badge?: boolean;
};

/** 서랍·패널 목록의 한 줄 버튼(높이 48px). 접근성 이름은 children 글자 */
export function ListRow({
  icon,
  trailing,
  tone = 'default',
  badge = false,
  className,
  children,
  type = 'button',
  ...props
}: ListRowProps) {
  return (
    <button
      type={type}
      className={cn(
        BUTTON_BASE,
        'min-h-12 w-full justify-start gap-3 px-3 text-left text-body hover:bg-fg/8 active:bg-fg/12',
        '[&_svg]:size-6',
        tone === 'danger' ? 'text-danger' : 'text-fg',
        className,
      )}
      {...props}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {badge && <Badge />}
      {trailing !== undefined && (
        <span className="text-caption font-medium text-fg-dim">{trailing}</span>
      )}
    </button>
  );
}
