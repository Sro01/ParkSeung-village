import { sanitizeLayout } from '@psv/game-core';
import { FURNITURE, type FurnitureDef } from '@psv/shared';
import { useMemo } from 'react';
import { useProgressStore } from '@/store/progress';

/** 가진 가구(정의 순서)와 그중 방에 놓인 것의 id */
export function useMyFurniture(): {
  owned: readonly FurnitureDef[];
  placed: ReadonlySet<string>;
} {
  const items = useProgressStore((s) => s.progress?.ownedItems);
  const layout = useProgressStore((s) => s.progress?.homeLayout);
  return useMemo(
    () => ({
      owned: FURNITURE.filter((f) => items?.includes(f.id)),
      placed: new Set(sanitizeLayout(layout ?? [], items ?? []).map((f) => f.id)),
    }),
    [items, layout],
  );
}
