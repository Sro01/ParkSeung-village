import type { FurnitureCategory, FurnitureDef } from '@psv/shared';
import { Archive, Cat, Flower2, LampDesk, Sofa } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '@/ui/cn';

const CATEGORY_ICONS: Record<FurnitureCategory, typeof Cat> = {
  rest: Sofa,
  table: LampDesk,
  storage: Archive,
  deco: Flower2,
  cat: Cat,
};

/** 가구 그림. 그림이 준비되기 전이거나 못 만들면 종류 아이콘을 보인다 */
export function FurnitureThumb({ def, className }: { def: FurnitureDef; className?: string }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let cancelled = false;
    void import('@/render/home/furnitureModels')
      .then((m) => m.furnitureThumbnails())
      .then((all) => {
        if (!cancelled) setSrc(all.get(def.id));
      })
      // WebGL을 못 쓰는 기기에서도 아이콘으로 고를 수 있다
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [def.id]);
  const Icon = CATEGORY_ICONS[def.category];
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
