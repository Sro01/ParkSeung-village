import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/ui/cn';

export type PanelProps = Omit<ComponentProps<'section'>, 'title'> & {
  title?: ReactNode;
};

/**
 * 불투명한 어두운 판(목록·긴 글이 있는 큰 패널, 결과 카드). 제목은 판 안 첫 줄(title 18px).
 * 3D 위에 잠깐 뜨는 것은 Panel이 아니라 Sheet(서랍·스트립)를 쓴다.
 */
export function Panel({ title, className, children, ...props }: PanelProps) {
  return (
    <section
      className={cn(
        'legacy-on-dark relative flex flex-col gap-3 rounded-panel border border-line bg-panel p-4 text-fg',
        className,
      )}
      {...props}
    >
      {title !== undefined && <h2 className="text-title font-extrabold">{title}</h2>}
      {children}
    </section>
  );
}
