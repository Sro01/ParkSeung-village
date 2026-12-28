import { cn } from '@/ui/cn';

/** 버튼 왼쪽 위 모서리의 키 안내. 데스크톱(정밀 포인터)에서만 보인다 */
export function KeyHint({ children, className }: { children: string; className?: string }) {
  return (
    <kbd
      aria-hidden
      className={cn(
        'absolute -top-1 -left-1 hidden min-w-5 rounded-chip bg-panel px-1 text-center text-caption font-semibold text-fg [@media(pointer:fine)]:block',
        className,
      )}
    >
      {children}
    </kbd>
  );
}
