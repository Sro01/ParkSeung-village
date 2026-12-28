import type { Mesh, MeshLambertMaterial } from 'three';
import { PerspectiveCamera, PointLight, Raycaster, Texture, TextureLoader, Vector3 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_HOME_STYLE, MAPS, type PlacedFurniture } from '@psv/shared';
import type { Engine } from '../engine';
import { createCatSight } from '../sandbox/catSight';
import { buildHome, roomMood, type HomeView } from './homeView';

const bed: PlacedFurniture = { id: 'furn_bed', x: 1, z: 1, rot: 0 };
const rug: PlacedFurniture = { id: 'furn_rug_round', x: 4, z: 3, rot: 0 };
const cushion: PlacedFurniture = { id: 'furn_cushion', x: 5, z: 4, rot: 0 };

const engine = {
  renderer: { capabilities: { getMaxAnisotropy: () => 1 } },
} as unknown as Engine;
const build = () => buildHome(engine, MAPS.myroom);
const model = (v: HomeView, id: string) => v.root.getObjectByName(id);
const down = (x: number, z: number) => new Raycaster(new Vector3(x, 5, z), new Vector3(0, -1, 0));

afterEach(() => vi.restoreAllMocks());

describe('buildHome', () => {
  it('액자 그림은 오면 걸고 방과 함께 해제한다. 못 받아도, 방을 떠난 뒤에 와도 괜찮다', async () => {
    const load = vi.spyOn(TextureLoader.prototype, 'loadAsync');
    const settle = () => new Promise((r) => setTimeout(r));
    const freed = vi.fn();
    const texture = () => {
      const t = new Texture<HTMLImageElement>();
      t.addEventListener('dispose', freed);
      return t;
    };
    load.mockResolvedValueOnce(texture());
    const hung = await build();
    await settle();
    expect(model(hung, 'HomePortrait')).toBeDefined();
    hung.dispose();
    expect(freed).toHaveBeenCalledTimes(1);

    load.mockResolvedValueOnce(texture());
    (await build()).dispose();
    await settle();
    expect(freed).toHaveBeenCalledTimes(2);

    load.mockRejectedValueOnce(new Error('그림 없음'));
    const bare = await build();
    await settle();
    expect(model(bare, 'HomeShell')).toBeDefined();
    expect(model(bare, 'HomePortrait')).toBeUndefined();
    bare.dispose();
  });

  it('액자는 걸었을 때만 보인다', async () => {
    const v = await build();
    const picture = model(v, 'HomePicture');
    expect(picture?.visible).toBe(false);
    v.setStyle({ ...DEFAULT_HOME_STYLE, frame: 'frame_seungjil' });
    expect(picture?.visible).toBe(true);
    v.setStyle(DEFAULT_HOME_STYLE);
    expect(picture?.visible).toBe(false);
    v.dispose();
  });

  it('전광판에 누끼 사진이 붙고, 끌거나 뺐다 다시 놓아도 사진이 남는다', async () => {
    const texture = new Texture<HTMLImageElement>();
    const freed = vi.fn();
    texture.addEventListener('dispose', freed);
    vi.spyOn(TextureLoader.prototype, 'loadAsync').mockResolvedValueOnce(texture);
    const board: PlacedFurniture = { id: 'furn_billboard', x: 4, z: 1, rot: 0 };
    const v = await build();
    v.setLayout([board]);
    const shown = () => {
      const looks: boolean[] = [];
      model(v, 'furn_billboard')?.traverse((o) => {
        const m = (o as Mesh).material as MeshLambertMaterial | undefined;
        if (m?.map === texture) looks.push(m.visible);
      });
      // 꺼진 화면과 켜진 화면
      return looks.length === 2 && looks.every(Boolean);
    };
    expect(shown()).toBe(false);
    await new Promise((r) => setTimeout(r));
    expect(shown()).toBe(true);
    v.preview({ ...board, x: 6 }, false);
    expect(shown()).toBe(true);
    v.preview(null, true);
    v.setLayout([]);
    v.setLayout([board]);
    expect(shown()).toBe(true);
    expect(freed).not.toHaveBeenCalled();
    v.dispose();
    expect(freed).toHaveBeenCalledTimes(1);
  });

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

  it('벽지·바닥은 바뀐 것만 다시 만들고 이전 것을 해제한다. 모르는 id는 기본', async () => {
    const v = await build();
    const geo = (name: string) => (model(v, name) as Mesh).geometry;
    const wall = geo('HomeWallpaper');
    const floor = geo('HomeFlooring');
    let freed = 0;
    wall.addEventListener('dispose', () => freed++);
    v.setStyle({ wall: 'wall_none', floor: 'wall_paw', frame: 'x' });
    expect(geo('HomeWallpaper')).toBe(wall);
    expect(geo('HomeFlooring')).toBe(floor);
    v.setStyle({ wall: 'wall_paw', floor: 'floor_wood', frame: 'frame_none' });
    expect(freed).toBe(1);
    expect(geo('HomeWallpaper')).not.toBe(wall);
    expect(geo('HomeFlooring')).toBe(floor);
    v.dispose();
  });

  it('방 불을 끄면 켜진 스탠드와 전광판만 둘레를 밝히고 조명 수는 그대로다', async () => {
    const v = await build();
    const power = () =>
      v.root.children.filter((o) => o instanceof PointLight).map((l) => l.intensity > 0);
    const glows = (id: string) => model(v, id)?.getObjectByName('Glow')?.visible;
    v.setLayout([
      { id: 'furn_lamp', x: 2, z: 2, rot: 0 },
      { id: 'furn_tv', x: 5, z: 2, rot: 0 },
      { id: 'furn_billboard', x: 7, z: 2, rot: 0 },
    ]);
    expect(power()).toEqual([false, false, false]);
    expect(glows('furn_lamp')).toBe(true);
    v.setLightsOff(new Set(['room', 'furn_tv']));
    expect(power()).toEqual([true, false, true]);
    expect(glows('furn_tv')).toBe(false);
    expect(glows('furn_billboard')).toBe(true);
    v.setLightsOff(new Set(['room', 'furn_tv', 'furn_billboard']));
    expect(power()).toEqual([true, false, false]);
    expect(glows('furn_billboard')).toBe(false);
    v.setLayout([]);
    expect(power()).toEqual([false, false, false]);
    v.dispose();
  });

  it('방 불을 끄면 해와 하늘빛은 낮추고, 씅질이 윤곽을 살리는 테두리 빛은 덜 낮춘다', () => {
    const on = roomMood(false);
    const off = roomMood(true);
    expect(off.sun.power).toBeLessThan(on.sun.power * 0.3);
    expect(off.sky.power).toBeLessThan(on.sky.power * 0.5);
    expect(off.rim.power).toBeGreaterThan(on.rim.power * 0.5);
  });

  it('가구는 옮긴 자리에서 씅질이를 가리고, 카메라 쪽 벽은 접히니 가리지 않는다', async () => {
    const v = await build();
    const camera = new PerspectiveCamera(50, 844 / 390, 0.1, 300);
    // 남쪽 벽 밖
    camera.position.set(6, 3, 12);
    camera.lookAt(6, 1, 4.5);
    // 씅질이 몸 자리의 점들
    const body = [0.2, 0.5, 0.8].map((y) => new Vector3(6, y, 4.5));
    const sees = () => createCatSight(camera).sees(body, v.solids());
    expect(sees()).toBe(true);
    v.setLayout([{ id: 'furn_wardrobe', x: 5, z: 6, rot: 0 }]);
    expect(sees()).toBe(false);
    v.setLayout([{ id: 'furn_wardrobe', x: 1, z: 1, rot: 0 }]);
    expect(sees()).toBe(true);
    v.dispose();
  });
});
