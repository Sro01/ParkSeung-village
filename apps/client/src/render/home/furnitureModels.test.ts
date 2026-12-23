import { Box3, Raycaster, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { FURNITURE, type FurnitureDef } from '@psv/shared';
import { disposeObject } from '../dispose';
import { createFurnitureModel, photoMaterial } from './furnitureModels';

const photo = photoMaterial();

describe('createFurnitureModel', () => {
  it.each(FURNITURE.map((f) => [f.id, f as FurnitureDef] as const))(
    '%s: 칸 안에 들어가고 윗면 높이가 맞는다',
    (id, def) => {
      const model = createFurnitureModel(id, photo);
      expect(model.children).toHaveLength('switchable' in def || id === 'furn_billboard' ? 2 : 1);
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

  it('숨숨집은 앞이 뚫려 있고 옆과 뒤는 막혀 있다', () => {
    const model = createFurnitureModel('furn_cat_house', photo);
    const hit = (from: [number, number, number], to: [number, number, number]) =>
      new Raycaster(new Vector3(...from), new Vector3(...to)).intersectObject(model, true)[0]
        ?.point ?? new Vector3(9, 9, 9);
    for (const x of [-0.28, 0, 0.28]) expect(hit([x, 0.4, 2], [0, 0, -1]).z).toBeLessThan(-0.3);
    expect(hit([2, 0.4, 0], [-1, 0, 0]).x).toBeGreaterThan(0.4);
    expect(hit([0, 0.4, -2], [0, 0, 1]).z).toBeLessThan(-0.4);
    disposeObject(model);
  });

  it('모르는 id면 빈 그룹', () => {
    expect(createFurnitureModel('furn_none', photo).children).toHaveLength(0);
  });
});
