import type { LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '@/ui/cn';

/** 3D 쪽에서 늦게 받아 오는 그림. 준비되기 전이거나 못 만들면 아이콘을 보인다. load는 모듈에 둔 함수여야 한다 */
export function LazyThumb({
  id,
  load,
  icon: Icon,
  className,
}: {
  id: string;
  load(id: string): Promise<string | undefined>;
  icon: LucideIcon;
  className?: string;
}) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let cancelled = false;
    load(id)
      .then((image) => {
        if (!cancelled) setSrc(image);
      })
      // WebGL을 못 쓰는 기기에서도 아이콘으로 고를 수 있다
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [id, load]);
  return (
    <span
      aria-hidden
      className={cn('grid shrink-0 place-items-center text-fg-dim [&_svg]:size-6', className)}
    >
      {src ? (
        <img src={src} alt="" draggable={false} className="size-full object-contain" />
      ) : (
        <Icon />
      )}
    </span>
  );
}
