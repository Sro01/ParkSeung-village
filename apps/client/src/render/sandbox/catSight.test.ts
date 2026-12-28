// @vitest-environment node
import { readFileSync } from 'node:fs';
import { BoxGeometry, Matrix4, PerspectiveCamera, Texture, TextureLoader } from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { beforeAll, expect, it, vi } from 'vitest';
import { CAT_TUNING, guestSpots } from '@psv/game-core';
import { MAPS, type CatStateName, type PlacedFurniture } from '@psv/shared';
import type { Engine } from '../engine';
import { createFirstPerson } from '../firstPerson';
import { createCatSight } from './catSight';
import type { CatView } from './catView';
import { createBlocker } from './occlusion';

// 실제 glb를 파일에서 읽는다(네트워크 없이)
vi.mock('../assets', () => ({
  loadGltf: async (url: string): Promise<GLTF> => {
    const buf = readFileSync(new URL(`../../../public${url}`, import.meta.url));
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    await MeshoptDecoder.ready;
    return new Promise((res, rej) =>
      new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parse(ab, '', res, rej),
    );
  },
}));
// 그림자 텍스처는 캔버스가 필요해 빈 그룹으로 대신한다
vi.mock('../engine', async () => {
  const { Group } = await import('three');
  return { createBlobShadow: () => new Group() };
});

const { createCatView } = await import('./catView');

let cat: CatView;
beforeAll(async () => {
  cat = await createCatView();
});

const run = (ms: number) => {
  for (let t = 0; t < ms; t += 50) cat.update(50);
};
const stand = (x: number, z: number, facing = 0, state: CatStateName = 'idle') => {
  cat.setGuestSpot(null);
  cat.resetPose();
  cat.setState(state);
  cat.setPose({ x, z }, 0, facing);
  run(1000);
};
const box = (w: number, h: number, x: number, z: number) =>
  createBlocker(new BoxGeometry(w, h, 0.2), new Matrix4().makeTranslation(x, h / 2, z));

function look(from: [number, number, number], to: [number, number, number]) {
  const camera = new PerspectiveCamera(50, 844 / 390, 0.1, 300);
  camera.position.set(...from);
  camera.lookAt(...to);
  return createCatSight(camera);
}

it('화면 안이면 보이고, 옆으로 벗어나거나 카메라 뒤면 안 보인다', () => {
  stand(0, 0);
  expect(look([0, 3, 6], [0, 1, 0]).sees(cat.bodyPoints(), [])).toBe(true);
  expect(look([0, 3, 6], [20, 1, 0]).sees(cat.bodyPoints(), [])).toBe(false);
  expect(look([0, 3, 6], [0, 3, 12]).sees(cat.bodyPoints(), [])).toBe(false);
});

it('벽에 가리면 안 보이고, 낮은 울타리·가로등처럼 일부만 가리면 보인다', () => {
  stand(0, 0);
  const sight = look([0, 3, 6], [0, 1, 0]);
  const sees = (...solids: Parameters<typeof sight.sees>[1]) =>
    sight.sees(cat.bodyPoints(), solids);
  expect(sees(box(4, 3, 0, 2))).toBe(false);
  expect(sees(box(4, 3, 0, -2))).toBe(true);
  expect(sees(box(4, 0.5, 0, 0.6))).toBe(true);
  expect(sees(box(0.2, 5, 0, 2))).toBe(true);
  // 따로는 일부만 가리는 둘이 함께 다 가린다
  const [left, right] = [box(2.1, 3, -1, 2), box(2.1, 3, 1, 2)];
  expect(sees(left)).toBe(true);
  expect(sees(left, right)).toBe(false);
});

it('1인칭 기본 시선: 부르면 와서 서는 거리에서는 어디를 보든, 앉거나 자도 계속 보인다', () => {
  const camera = new PerspectiveCamera(50, 844 / 390, 0.1, 300);
  const eyes = createFirstPerson(camera);
  const sight = createCatSight(camera);
  const lookAhead = (yaw: number) => eyes.update(1000, true, { x: 0, y: 0, z: 0 }, yaw, 0);
  for (const state of ['idle', 'loaf', 'nap', 'groom', 'bellyUp', 'purr'] as const)
    for (const facing of [0, Math.PI / 2, Math.PI, -Math.PI / 2])
      for (const gap of [CAT_TUNING.stopDist, 1.1, 1.4]) {
        stand(0, -gap, facing, state);
        lookAhead(0);
        for (let t = 0; t < 3000; t += 100) {
          run(100);
          expect(sight.sees(cat.bodyPoints(), []), `${state} ${facing} ${gap}`).toBe(true);
        }
        // 등지면 곁이어도 안 보인다
        lookAhead(Math.PI);
        expect(sight.sees(cat.bodyPoints(), [])).toBe(false);
      }
});

it('숨숨집에 들어간 씅질이는 입구 쪽에서만 보인다', async () => {
  vi.spyOn(TextureLoader.prototype, 'loadAsync').mockResolvedValue(new Texture<HTMLImageElement>());
  const { buildHome } = await import('../home/homeView');
  const engine = { renderer: { capabilities: { getMaxAnisotropy: () => 1 } } };
  const home = await buildHome(engine as unknown as Engine, MAPS.myroom);
  const layout: PlacedFurniture[] = [{ id: 'furn_cat_house', x: 5, z: 4, rot: 2 }];
  home.setLayout(layout);
  const [spot] = guestSpots(layout, new Set());
  if (!spot) throw new Error('숨숨집 자리가 없다');
  stand(spot.at.x, spot.at.z);
  cat.setGuestSpot(spot);
  run(2000);
  // 입구는 -z 쪽
  for (const [y, far] of [
    [2.2, 4],
    [3, 6],
    [1.55, 2],
  ] as const) {
    const from = (z: number) =>
      look([5.5, y, z], [5.5, 0.6, 4.5]).sees(cat.bodyPoints(), home.solids());
    expect(from(4.5 - far), `앞 ${y}`).toBe(true);
    expect(from(4.5 + far), `뒤 ${y}`).toBe(false);
  }
  home.dispose();
});
