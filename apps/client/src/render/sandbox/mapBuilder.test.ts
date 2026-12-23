import {
  DONG101_PROP_KINDS,
  MAPS,
  PARKSEUNG_PROP_KINDS,
  PROP_FOOTPRINTS,
  VILLAGE_DECORATIONS,
  groundHeight,
  type MapDef,
} from '@psv/shared';
import {
  BoxGeometry,
  Group,
  InstancedMesh,
  type Material,
  Mesh,
  MeshBasicMaterial,
  TextureLoader,
} from 'three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GLTF } from '../assets';
import { markShared } from '../dispose';
import type { Engine } from '../engine';
import { PROP_FADES } from './propFades';
import { buildMap } from './mapBuilder';

const gltf = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('../assets', () => ({
  loadGltf: () => Promise.resolve(gltf.current),
  unloadGltf: () => Promise.resolve(),
}));

/** 소품 glb 대신: 종류마다 발자국 크기 상자 몸통 하나, 간판이 있는 종류는 글자 면도 */
function fakeProps(): GLTF {
  const scene = new Group();
  const add = (name: string, w: number, h: number, d: number) => {
    const node = new Group();
    node.name = name;
    const body = new Mesh(new BoxGeometry(w, h, d), new MeshBasicMaterial());
    body.name = `${name}_body`;
    body.position.y = h / 2;
    node.add(body);
    if (name === 'gate_arch') {
      const face = new Mesh(new BoxGeometry(4, 1, 0.1), new MeshBasicMaterial());
      face.name = 'gate_arch_sign';
      node.add(face);
    }
    scene.add(node);
  };
  for (const kind of new Set([...PARKSEUNG_PROP_KINDS, ...DONG101_PROP_KINDS])) {
    const f = PROP_FOOTPRINTS[kind];
    add(kind, f.w, f.h, f.d);
  }
  for (const d of VILLAGE_DECORATIONS) add(d.id, 1, 2, 1);
  markShared(scene);
  return { scene } as unknown as GLTF;
}

const engine = {
  renderer: { capabilities: { getMaxAnisotropy: () => 1 } },
} as unknown as Engine;

const instanced = (root: Group) => {
  const out: InstancedMesh[] = [];
  root.traverse((o) => {
    if (o instanceof InstancedMesh) out.push(o);
  });
  return out;
};
const matrices = (root: Group) => instanced(root).map((m) => Array.from(m.instanceMatrix.array));
const ghosts = (root: Group) => root.getObjectsByProperty('name', 'PropGhost');

/** 소품을 사이에 두고 마주 본 카메라와 발밑 */
function across(map: MapDef, index: number) {
  const prop = map.props[index];
  if (!prop) throw new Error('소품이 없다');
  const { w, d, h } = PROP_FOOTPRINTS[prop.kind];
  const { x, z } = prop.at;
  const y = groundHeight(map, prop.at) + h / 2;
  const half = (Math.abs(Math.cos(prop.rotY)) * d + Math.abs(Math.sin(prop.rotY)) * w) / 2 + 0.05;
  return { eye: { x: x - 0.01, y, z: z - half }, feet: { x, y: y - 1, z: z + half } };
}

beforeEach(() => {
  gltf.current = fakeProps();
  vi.spyOn(TextureLoader.prototype, 'loadAsync').mockRejectedValue(new Error('사진 없음'));
});
afterEach(() => vi.restoreAllMocks());

// 마이룸은 고정 소품이 없고 homeView가 그린다
it.each([MAPS.parkseung, MAPS.dong101])(
  '$id: 반투명 대상 소품은 모두 유령이 되었다가 원래대로 돌아온다',
  async (map) => {
    const view = await buildMap(engine, map);
    view.setPortalVisible(true);
    const before = matrices(view.root);
    let checked = 0;
    map.props.forEach((prop, i) => {
      if (!PROP_FADES[prop.kind]) return;
      const { eye, feet } = across(map, i);
      view.fader.update(200, eye, feet);
      expect(view.fader.ghostCount, `${prop.kind} ${i}`).toBeGreaterThan(0);
      expect(matrices(view.root)).not.toEqual(before);
      view.fader.update(200, null, feet);
      expect(ghosts(view.root)).toEqual([]);
      checked++;
    });
    expect(checked).toBeGreaterThan(10);
    expect(matrices(view.root)).toEqual(before);
    view.dispose();
  },
);

it('간판이 있는 소품은 글자 면까지 함께 바뀐다', async () => {
  const map = MAPS.parkseung;
  const view = await buildMap(engine, map);
  const sign = view.root.getObjectByName('gate_arch_sign');
  const { eye, feet } = across(
    map,
    map.props.findIndex((p) => p.kind === 'gate_arch'),
  );
  view.fader.update(200, eye, feet);
  expect(sign?.visible).toBe(false);
  // 몸통 깊이·색 + 글자 면
  expect(ghosts(view.root)).toHaveLength(3);
  view.fader.update(200, null, feet);
  expect(sign?.visible).toBe(true);
  view.dispose();
});

it('켜진 장식(캣타워)만 반투명해지고, 반투명한 채로 맵을 해제하면 유령 재질도 풀린다', async () => {
  const map = MAPS.parkseung;
  const view = await buildMap(engine, map);
  const slot = map.decorationSlots[9];
  if (!slot) throw new Error('장식 자리가 없다');
  const eye = { x: slot.x, y: 2, z: slot.z - 1.5 };
  const feet = { x: slot.x, y: 0, z: slot.z + 1.5 };
  view.fader.update(200, eye, feet);
  expect(view.fader.ghostCount).toBe(0);
  view.setDecorations(['deco_9']);
  view.fader.update(200, eye, feet);
  expect(view.fader.ghostCount).toBe(1);

  const made = ghosts(view.root).map((g) => (g as Mesh).material as Material);
  const freed = made.map((m) => vi.spyOn(m, 'dispose'));
  const source = (gltf.current as GLTF).scene.getObjectByName('deco_9_body') as Mesh;
  const geometry = vi.spyOn(source.geometry, 'dispose');
  view.dispose();
  for (const f of freed) expect(f).toHaveBeenCalled();
  expect(geometry).not.toHaveBeenCalled();
  expect(ghosts(view.root)).toEqual([]);
});
