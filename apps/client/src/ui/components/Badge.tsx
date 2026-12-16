import { cn } from '@/ui/cn';

/** 새 소식 점(8px, 숫자 없음). 보이기만 하므로 알릴 글은 버튼 이름 쪽에서 정한다 */
export function Badge({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('pointer-events-none block size-2 rounded-full bg-hot ring-2 ring-panel', className)}
    />
  );
}
