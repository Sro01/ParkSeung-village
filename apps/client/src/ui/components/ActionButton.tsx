import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/ui/cn';

export type ActionButtonProps = Omit<ComponentProps<'button'>, 'children'> & {
  /** 버튼 이름(접근성 이름도 이것) */
  label: string;
  /** 원 안 아이콘. 없으면 라벨을 원 안에 쓴다(짧은 글자: "팡팡!") */
  icon?: ReactNode;
  /** md 72px(기본) · lg 88px(연타 전용) */
  size?: 'md' | 'lg';
  /** 버튼 위 한 줄 안내(막힌 이유 등) */
  hint?: string | null;
  /** 데스크톱(정밀 포인터)에서만 보이는 키 안내, 예: "E" */
  keyHint?: string;
};

/**
 * 화면에 하나뿐인 주 행동 버튼(오른쪽 아래 엄지 자리). 노란 원 + 아래 두께 3px이 UI의 유일한 블록 포인트다.
 * 비활성은 투명도가 아니라 채도를 뺀 회색.
 */
export function ActionButton({
  label,
  icon,
  size = 'md',
  hint,
  keyHint,
  className,
  type = 'button',
  ...props
}: ActionButtonProps) {
  return (
    <div className={cn('flex flex-col items-center gap-1.5', className)}>
      {hint && (
        <p className="max-w-56 rounded-ui bg-glass-strong px-2 py-1 text-center text-caption font-semibold text-fg">
          {hint}
        </p>
      )}
      <button
        type={type}
        className="group focus-ring flex cursor-pointer flex-col items-center gap-1 rounded-panel outline-none select-none disabled:cursor-not-allowed"
        {...props}
      >
        <span
          className={cn(
            'relative grid place-items-center rounded-full bg-accent text-on-accent shadow-block',
            'transition-[scale,filter] duration-[120ms] ease-out',
            'group-active:group-enabled:scale-95 group-active:group-enabled:brightness-110',
            'group-disabled:bg-panel-item group-disabled:text-fg-mute group-disabled:shadow-none',
            size === 'lg' ? 'size-(--action-lg) [&_svg]:size-10' : 'size-(--action) [&_svg]:size-8',
          )}
        >
          {icon ?? (
            <span className={cn('font-extrabold', size === 'lg' ? 'text-display' : 'text-title')}>
              {label}
            </span>
          )}
          {keyHint && (
            <kbd
              aria-hidden
              className="absolute -top-1 -left-1 hidden min-w-5 rounded-chip bg-panel px-1 text-center text-caption font-semibold text-fg [@media(pointer:fine)]:block"
            >
              {keyHint}
            </kbd>
          )}
        </span>
        {icon && (
          <span className="max-w-32 rounded-ui bg-glass px-2 text-center text-body font-extrabold break-keep text-fg text-shadow-scene group-disabled:text-fg-dim">
            {label}
          </span>
        )}
      </button>
    </div>
  );
}
