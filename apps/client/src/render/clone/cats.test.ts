// @vitest-environment node
import { readFileSync } from 'node:fs';
import {
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  SkinnedMesh,
  Vector3,
  type BufferGeometry,
  type Material,
  type Object3D,
} from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  CLONE_ACTIONS,
  CLONE_TUNING,
  DEFAULT_OUTFIT,
  type CloneAction,
  type CloneCatView,
} from '@psv/shared';
import { isShared, markShared } from '../dispose';

// 실제 glb를 파일에서 한 번만 읽고, 앱의 캐시처럼 공유 표시를 한다
const cache = new Map<string, Promise<GLTF>>();
vi.mock('../assets', () => ({
  loadGltf: (url: string): Promise<GLTF> => {
    const read = async () => {
      const buf = readFileSync(new URL(`../../../public${url}`, import.meta.url));
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
      await MeshoptDecoder.ready;
      const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(ab, '');
      markShared(gltf.scene);
      return gltf;
    };
    const hit = cache.get(url) ?? read();
    cache.set(url, hit);
    return hit;
  },
}));
// 그림자 텍스처와 이름표는 캔버스가 필요하다
vi.mock('../engine', () => ({
  createBlobShadows: (n: number) =>
    new InstancedMesh(new PlaneGeometry(), new MeshBasicMaterial(), n),
}));
vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) });

const { CLONE_MOTIONS, createCloneCats } = await import('./cats');
const { residentGone } = await import('./reveal');
const { loadGltf } = await import('../assets');
const { CAT_URL } = await import('../sandbox/catView');

// 원점을 남쪽에서 바라본다. 화면은 z = 0에서 좌우로 약 9m
const camera = new PerspectiveCamera(50, 2, 0.1, 300);
camera.position.set(0, 2, 10);

const { cloneMs, residentMs } = CLONE_TUNING.vanish;
const view = (id: string, action: CloneAction = 'idle', x = 0): CloneCatView => ({
  id,
  x,
  z: 0,
  ry: 0,
  action,
});
const run = (
  cats: Awaited<ReturnType<typeof createCloneCats>>,
  list: CloneCatView[],
  ms: number,
) => {
  for (let t = 0; t < ms; t += 16) cats.update(list, 16, camera);
};
const fur = (root: Object3D) => root.getObjectByName('HerdSeungjilFur') as SkinnedMesh;
const holograms = (root: Object3D) =>
  root.children.filter((c) => c.name === 'Dissolve' && c.visible).length;
const drawn = (root: Object3D) =>
  fur(root).visible ? fur(root).geometry.drawRange.count / furIndices : 0;
const who = (cat: string) =>
  ({ cat, member: 'm', nickname: '지은', gender: 'female', outfit: DEFAULT_OUTFIT }) as const;

let glb: GLTF;
let furIndices = 0;
beforeAll(async () => {
  glb = await loadGltf(CAT_URL);
  glb.scene.traverse((o) => {
    if (o instanceof SkinnedMesh && (o.material as Material).name === 'SeungjilFur')
      furIndices = (o.geometry as BufferGeometry).index?.count ?? 0;
  });
});

describe('createCloneCats', () => {
  it('목록에 맞춰 만들고 지우며, 몇 마리든 메시 수가 같고 판이 통째로 바뀌어도 자리가 모자라지 않는다', async () => {
    const cats = await createCloneCats(4);
    const meshes = cats.root.children.length;
    cats.update([view('a'), view('b', 'walk'), view('c', 'loaf')], 16, camera);
    expect(drawn(cats.root)).toBe(3);
    cats.update([view('b'), view('c')], 16, camera);
    expect(drawn(cats.root)).toBe(2);
    cats.update(
      ['w', 'x', 'y', 'z'].map((id) => view(id)),
      16,
      camera,
    );
    expect(drawn(cats.root)).toBe(4);
    expect(cats.root.children).toHaveLength(meshes);
    cats.update([], 16, camera);
    expect(drawn(cats.root)).toBe(0);
    cats.dispose();
  });

  it('모든 동작의 클립이 glb에 있고, 냥펀치는 정해진 시간에 끝나 선 자세로 돌아온다', async () => {
    const names = glb.animations.map((a) => a.name);
    for (const action of CLONE_ACTIONS) {
      const motion = CLONE_MOTIONS[action];
      if (motion) expect(names, action).toContain(motion.clip);
    }
    const cats = await createCloneCats(1);
    // 자리 하나뿐이라 묶음의 뼈가 곧 이 씅질이의 뼈다
    const paw = fur(cats.root).skeleton.getBoneByName('FrontPawR')!;
    const height = () => paw.getWorldPosition(new Vector3()).y;
    run(cats, [view('a')], 500);
    const stand = height();
    let top = 0;
    for (let t = 0; t < CLONE_TUNING.punch.swingMs; t += 16) {
      cats.update([view('a', 'punch')], 16, camera);
      top = Math.max(top, height());
    }
    expect(top).toBeGreaterThan(stand + 0.4);
    expect(height()).toBeCloseTo(stand, 1);
    cats.dispose();
  });

  it('동작이 짧게 번갈아 바뀌어도 자세가 튀지 않는다', async () => {
    const cats = await createCloneCats(1);
    const head = fur(cats.root).skeleton.getBoneByName('Head')!;
    const now = new Vector3();
    const before = new Vector3();
    run(cats, [view('a')], 500);
    head.getWorldPosition(before);
    const order: CloneAction[] = ['walk', 'idle', 'loaf', 'walk', 'groom', 'idle', 'eat', 'stun'];
    for (let i = 0; i < 160; i++) {
      cats.update([view('a', order[Math.floor(i / 5) % order.length])], 16, camera);
      head.getWorldPosition(now);
      expect(now.distanceTo(before)).toBeLessThan(0.12);
      before.copy(now);
    }
    cats.dispose();
  });

  it('꺼지는 씅질이만 묶음에서 빠져 따로 그려지고, 다 꺼지면 안 보이고, 목록에서 빠지면 지워진다', async () => {
    const cats = await createCloneCats(3);
    const idle = cats.root.children.length;
    run(cats, [view('a'), view('b')], 200);
    const list = [view('a'), view('b', 'hiss')];
    cats.update(list, 16, camera);
    expect(drawn(cats.root)).toBe(1);
    expect(holograms(cats.root)).toBe(1);
    run(cats, list, cloneMs);
    expect(holograms(cats.root)).toBe(0);
    cats.update([view('a')], 16, camera);
    expect(cats.root.children).toHaveLength(idle);
    cats.dispose();
  });

  it.each(['먼저', '나중에'])(
    '정체가 %s 와도 주민이 드러나고, 목록에서 빠지면 함께 지워진다',
    async (when) => {
      const cats = await createCloneCats(2);
      const idle = cats.root.children.length;
      cats.update([view('a')], 16, camera);
      if (when === '먼저') cats.reveal(who('a'));
      cats.update([view('a', 'reveal', 3)], 16, camera);
      if (when === '나중에') cats.reveal(who('a'));
      cats.update([view('a', 'reveal', 3)], 16, camera);
      await vi.waitFor(() => expect(cats.root.getObjectByName('Reveal')).toBeDefined());
      run(cats, [view('a', 'reveal', 3)], cloneMs);
      const shown = cats.root.getObjectByName('Reveal')!;
      expect(shown.visible).toBe(true);
      expect(shown.position.x).toBe(3);
      cats.update([], 16, camera);
      expect(cats.root.children).toHaveLength(idle);
      cats.dispose();
    },
  );

  it('화면 밖이면 그리지 않되 그림자가 걸치는 곳까지는 그리고, 안 보이는 동안에도 동작은 흐른다', async () => {
    const [seen, away] = [await createCloneCats(1), await createCloneCats(1)];
    const far = view('a', 'walk', 40);
    run(seen, [view('a', 'walk')], 400);
    run(away, [far], 400);
    expect(drawn(seen.root)).toBe(1);
    expect(drawn(away.root)).toBe(0);
    away.update([view('a', 'walk', 12)], 16, camera);
    expect(drawn(away.root)).toBe(1);
    // 돌아온 바로 그 프레임부터, 줄곧 보이던 것과 같은 자세다
    seen.update([view('a', 'walk')], 16, camera);
    away.update([view('a', 'walk')], 16, camera);
    seen.update([view('a', 'walk')], 16, camera);
    const paw = (c: typeof seen) =>
      fur(c.root).skeleton.getBoneByName('FrontPawL')!.getWorldPosition(new Vector3());
    expect(paw(away).distanceTo(paw(seen))).toBeLessThan(1e-4);
    seen.dispose();
    away.dispose();
  });

  it('꺼지는 중에 화면을 벗어났다 돌아와도 이어서 꺼지고, 주민도 같은 때에 보인다', async () => {
    const cats = await createCloneCats(2);
    cats.reveal(who('b'));
    const at = (x: number) => [view('a', 'hiss', x), view('b', 'reveal', x)];
    cats.update(at(40), 16, camera);
    await vi.waitFor(() => expect(cats.root.getObjectByName('Reveal')).toBeDefined());
    run(cats, at(40), cloneMs / 2);
    expect(holograms(cats.root)).toBe(0);
    expect(cats.root.getObjectByName('Reveal')!.visible).toBe(false);
    cats.update(at(0), 16, camera);
    expect(holograms(cats.root)).toBe(2);
    expect(cats.root.getObjectByName('Reveal')!.visible).toBe(true);
    run(cats, at(0), cloneMs / 2);
    expect(holograms(cats.root)).toBe(0);
    cats.dispose();
  });

  it('해제하면 만든 것은 모두 풀리고 glb 원본은 남는다', async () => {
    const cats = await createCloneCats(3);
    cats.reveal(who('b'));
    cats.update([view('a'), view('b', 'reveal'), view('c', 'stun')], 16, camera);
    await vi.waitFor(() => expect(cats.root.getObjectByName('Reveal')).toBeDefined());
    const left = new Set<BufferGeometry | Material>();
    cats.root.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const { geometry, material } = o as Mesh<BufferGeometry, Material>;
      for (const r of [geometry, material]) {
        if (isShared(r)) {
          r.addEventListener('dispose', () => expect.fail('공유 자원을 해제했다'));
          continue;
        }
        left.add(r);
        r.addEventListener('dispose', () => left.delete(r));
      }
    });
    expect(left.size).toBeGreaterThan(5);
    const bones = vi.spyOn(fur(cats.root).skeleton, 'dispose');
    cats.dispose();
    expect(left.size).toBe(0);
    expect(bones).toHaveBeenCalled();
  });
});

it('드러난 주민은 씅질이가 꺼지는 사이 나타나 상태에서 빠지기 전에 다 사라진다', () => {
  expect(residentGone(0)).toBe(1);
  expect(residentGone(cloneMs)).toBe(0);
  expect(residentGone(residentMs)).toBe(1);
});
