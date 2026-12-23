import { Raycaster, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { MAPS, type PlacedFurniture } from '@psv/shared';
import type { Engine } from '../engine';
import { buildHome, type HomeView } from './homeView';

const bed: PlacedFurniture = { id: 'furn_bed', x: 1, z: 1, rot: 0 };
const rug: PlacedFurniture = { id: 'furn_rug_round', x: 4, z: 3, rot: 0 };
const cushion: PlacedFurniture = { id: 'furn_cushion', x: 5, z: 4, rot: 0 };

const build = () => buildHome({} as Engine, MAPS.myroom);
const model = (v: HomeView, id: string) => v.root.getObjectByName(id);
const down = (x: number, z: number) => new Raycaster(new Vector3(x, 5, z), new Vector3(0, -1, 0));

describe('buildHome', () => {
  it('배치 차이만 반영한다: 옮긴 가구는 같은 모델을 쓴다', async () => {
    const v = await build();
    v.setLayout([bed, rug]);
    const before = model(v, 'furn_bed');
    v.setLayout([{ ...bed, x: 7, rot: 1 }, cushion, { id: 'furn_none', x: 1, z: 1, rot: 0 }]);
    expect(model(v, 'furn_bed')).toBe(before);
    expect(before?.position.toArray()).toEqual([8.5, 0, 2]);
    expect(before?.rotation.y).toBeCloseTo(Math.PI / 2);
    expect(model(v, 'furn_rug_round')).toBeUndefined();
    expect(model(v, 'furn_cushion')).toBeDefined();
    expect(model(v, 'furn_none')).toBeUndefined();
    v.dispose();
    v.dispose();
  });

  it('미리보기는 배치가 와도 유지되고 null이면 배치 자리로 돌아간다', async () => {
    const v = await build();
    v.setLayout([bed]);
    v.preview({ ...bed, x: 5 }, false);
    v.setLayout([{ ...bed, x: 3 }]);
    expect(model(v, 'furn_bed')?.position.x).toBe(6);
    v.preview(null, true);
    expect(model(v, 'furn_bed')?.position.x).toBe(4);
    expect(model(v, 'furn_bed')?.position.y).toBe(0);

    v.preview(cushion, true);
    expect(model(v, 'furn_cushion')).toBeDefined();
    v.preview(null, true);
    expect(model(v, 'furn_cushion')).toBeUndefined();
    v.dispose();
  });

  it('러그 위 가구를 먼저 집고, 빈 바닥이면 null', async () => {
    const v = await build();
    v.setLayout([rug, cushion]);
    expect(v.pick(down(5.5, 4.5))).toBe('furn_cushion');
    expect(v.pick(down(4.3, 3.3))).toBe('furn_rug_round');
    expect(v.pick(down(9.5, 7.5))).toBeNull();
    v.dispose();
  });
});
