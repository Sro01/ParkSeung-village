import { Box3, Raycaster, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { FURNITURE, type FurnitureDef } from '@psv/shared';
import { disposeObject } from '../dispose';
import { createFurnitureModel } from './furnitureModels';

describe('createFurnitureModel', () => {
  it.each(FURNITURE.map((f) => [f.id, f as FurnitureDef] as const))(
    '%s: 칸 안에 들어가고 윗면 높이가 맞는다',
    (id, def) => {
      const model = createFurnitureModel(id);
      expect(model.children).toHaveLength('switchable' in def ? 2 : 1);
      const box = new Box3().setFromObject(model);
      expect(box.min.y).toBeGreaterThanOrEqual(-0.001);
      const x = Math.max(-box.min.x, box.max.x);
      const z = Math.max(-box.min.z, box.max.z);
      expect(x).toBeLessThanOrEqual(def.w / 2 - 0.02);
      expect(z).toBeLessThanOrEqual(def.d / 2 - 0.02);
      if (!def.solid) expect(box.max.y).toBeLessThan(0.01);
      if (def.perch !== null) {
        const ray = new Raycaster(new Vector3(0.001, 5, 0.001), new Vector3(0, -1, 0));
        const top = ray.intersectObject(model, true)[0]?.point.y ?? 0;
        expect(Math.abs(top - def.perch)).toBeLessThanOrEqual(0.06);
        for (const seat of def.seats ?? []) {
          const at = new Raycaster(new Vector3(seat.x, 5, seat.z), new Vector3(0, -1, 0));
          const y = at.intersectObject(model, true)[0]?.point.y ?? 0;
          expect(Math.abs(y - def.perch)).toBeLessThanOrEqual(0.06);
        }
      }
      disposeObject(model);
    },
  );

  it('모르는 id면 빈 그룹', () => {
    expect(createFurnitureModel('furn_none').children).toHaveLength(0);
  });
});
