// @vitest-environment node
import { readFileSync } from 'node:fs';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Box3, SkinnedMesh, Vector3 } from 'three';
import { beforeEach, expect, it, vi } from 'vitest';

const assets = vi.hoisted(() => ({
  loaded: [] as string[],
  unloaded: [] as string[],
  broken: false,
}));

// 실제 glb를 파일에서 읽는다(네트워크 없이)
vi.mock('../assets', () => ({
  loadGltf: async (url: string): Promise<GLTF> => {
    assets.loaded.push(url);
    if (assets.broken && url.includes('santa')) throw new Error('받지 못함');
    const buf = readFileSync(new URL(`../../../public${url}`, import.meta.url));
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    await MeshoptDecoder.ready;
    return new Promise((res, rej) =>
      new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parse(ab, '', res, rej),
    );
  },
  unloadGltf: async (url: string) => void assets.unloaded.push(url),
}));
// 그림자 텍스처는 캔버스가 필요해 빈 그룹으로 대신한다
vi.mock('../engine', async () => {
  const { Group } = await import('three');
  return { createBlobShadow: () => new Group() };
});

const { createCatView, CAT_URL } = await import('./catView');
const { CAT_COSTUMES } = await import('./catCostume');

type Cat = Awaited<ReturnType<typeof createCatView>>;

const skins = (cat: Cat) => {
  const out: SkinnedMesh[] = [];
  cat.root.traverse((o) => {
    if (o instanceof SkinnedMesh) out.push(o);
  });
  return out;
};
const suitOf = (cat: Cat) => cat.root.getObjectByName('SeungjilSantaMesh') as SkinnedMesh;
const boxOf = (cat: Cat, mesh: SkinnedMesh) => {
  cat.root.updateMatrixWorld(true);
  mesh.computeBoundingBox();
  return new Box3().copy(mesh.boundingBox!).applyMatrix4(mesh.matrixWorld);
};

beforeEach(() => {
  assets.loaded = [];
  assets.unloaded = [];
  assets.broken = false;
});

it('옷을 고르지 않으면 옷 파일을 받지 않고 몸만 그린다', async () => {
  const cat = await createCatView();
  expect(assets.loaded).toEqual([CAT_URL]);
  expect(suitOf(cat)).toBeUndefined();
  cat.dispose();
  expect(assets.unloaded).toEqual([]);
});

it('산타 옷은 드로우콜 하나로 더해지고 몸의 뼈를 그대로 따라 움직인다', async () => {
  const cat = await createCatView({ costume: 'santa' });
  const bare = await createCatView();
  expect(skins(cat).length).toBe(skins(bare).length + 1);
  const suit = suitOf(cat);
  expect(Array.isArray(suit.material)).toBe(false);
  for (const bone of suit.skeleton.bones) expect(cat.root.getObjectByName(bone.name)).toBe(bone);

  // 모자 끝은 서 있을 때 귀보다 높고, 몸을 세우는 긁기에서 같이 올라간다
  cat.setPose({ x: 0, z: 0 }, 0, 0);
  for (let t = 0; t < 600; t += 20) cat.update(20);
  const standing = boxOf(cat, suit);
  const ears = cat.root.getObjectByName('EarL')!.getWorldPosition(new Vector3()).y;
  expect(standing.max.y).toBeGreaterThan(ears + 0.1);
  expect(standing.max.y).toBeLessThan(ears + 0.5);
  cat.setState('scratch');
  for (let t = 0; t < 900; t += 20) cat.update(20);
  expect(boxOf(cat, suit).max.y).toBeGreaterThan(standing.max.y + 0.3);
  cat.dispose();
  bare.dispose();
});

it('옷 파일을 못 받아도 옷 없이 나온다', async () => {
  assets.broken = true;
  const cat = await createCatView({ costume: 'santa' });
  expect(skins(cat).length).toBeGreaterThan(0);
  expect(suitOf(cat)).toBeUndefined();
  cat.dispose();
});

it('해제하면 옷 자원도 내린다', async () => {
  const cat = await createCatView({ costume: 'santa' });
  cat.dispose();
  expect(assets.unloaded).toEqual([CAT_COSTUMES.santa]);
});
