import type { FurnitureCategory, FurnitureDef } from '@psv/shared';
import { Archive, Cat, Flower2, LampDesk, Sofa, type LucideIcon } from 'lucide-react';
import { LazyThumb } from './LazyThumb';

const CATEGORY_ICONS: Record<FurnitureCategory, LucideIcon> = {
  rest: Sofa,
  table: LampDesk,
  storage: Archive,
  deco: Flower2,
  cat: Cat,
};

const load = async (id: string) =>
  (await (await import('@/render/home/furnitureModels')).furnitureThumbnails()).get(id);

/** 가구 그림. 없으면 종류 아이콘 */
export function FurnitureThumb({ def, className }: { def: FurnitureDef; className?: string }) {
  return (
    <LazyThumb id={def.id} load={load} icon={CATEGORY_ICONS[def.category]} className={className} />
  );
}
