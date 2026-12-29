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
  type Object3D,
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

const live = (house: number) => ({ homeId: `h${house}`, house, nickname: '츄르', visitors: 0 });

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
    view.setOpenPortals(map.portals.map((p) => p.to));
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

it('가리는 것에는 낮은 소품과 집이 들고, 비쳐 보이는 동안의 집과 숨긴 장식은 빠진다', async () => {
  const map = MAPS.parkseung;
  const view = await buildMap(engine, map);
  view.setOpenPortals(map.portals.map((p) => p.to));
  // 가짜 glb는 소품·장식마다 몸통이 하나다
  expect(view.solids()).toHaveLength(map.props.length);
  view.setDecorations(['deco_0']);
  expect(view.solids()).toHaveLength(map.props.length + 1);
  const { eye, feet } = across(
    map,
    map.props.findIndex((p) => p.kind === 'house_a'),
  );
  view.fader.update(200, eye, feet);
  expect(view.solids()).toHaveLength(map.props.length + 1 - view.fader.ghostCount);
  view.fader.update(200, null, feet);
  expect(view.solids()).toHaveLength(map.props.length + 1);
  view.dispose();
});

it('주인이 있는 집에만 문패와 문 앞 표시가 있고, 달라고 하지 않으면 아예 없다. 포털이 닫혀 있어도 보인다', async () => {
  const map = MAPS.parkseung;
  const plain = await buildMap(engine, map);
  plain.setResidents([live(3)]);
  expect(plain.root.getObjectByName('HousePlates')).toBeUndefined();
  plain.dispose();

  const view = await buildMap(engine, map, { friendVillage: true });
  view.setOpenPortals([]);
  const marks = view.root.getObjectByName('HouseMarkers') as InstancedMesh;
  expect(marks.visible).toBe(false);
  view.setResidents([live(3)]);
  expect(marks.visible).toBe(true);
  for (let o: Object3D | null = marks; o; o = o.parent) expect(o.visible).toBe(true);
  // 101동 포털 표시와 같은 모양·재질이라 함께 맥박친다
  const portal = view.root.getObjectByName('PortalMarker') as Mesh;
  expect(marks.geometry).toBe(portal.geometry);
  expect(marks.material).toBe(portal.material);
  view.dispose();
});

it('집이 반투명해지면 문패도 함께 바뀌었다가 돌아오고, 빈집은 문패 없이 바뀐다', async () => {
  const map = MAPS.parkseung;
  const view = await buildMap(engine, map, { friendVillage: true });
  view.setResidents(map.houses.flatMap((_, i) => (i % 2 ? [live(i)] : [])));
  const plates = () => view.root.getObjectsByProperty('name', 'HousePlate');
  const shown = () => plates().filter((p) => p.visible).length;
  const before = matrices(view.root);
  const face = (plates()[0] as Mesh).geometry;
  const plateGhosts = () => ghosts(view.root).filter((g) => (g as Mesh).geometry === face);
  const houses = map.props.flatMap((p, i) => (p.kind.startsWith('house_') ? [i] : []));
  expect(houses).toHaveLength(map.houses.length);
  houses.forEach((prop, house) => {
    const { eye, feet } = across(map, prop);
    view.fader.update(200, eye, feet);
    expect(view.fader.ghostCount).toBeGreaterThan(0);
    expect(shown(), `${house}`).toBe(house % 2 ? 5 : 6);
    expect(plateGhosts()).toHaveLength(house % 2);
    view.fader.update(200, null, feet);
    expect(shown()).toBe(6);
  });
  expect(matrices(view.root)).toEqual(before);

  // 반투명한 사이 이사 가면 유령 문패도 사라지고, 되돌아와도 다시 생기지 않는다
  const { eye, feet } = across(map, houses[1]!);
  view.fader.update(200, eye, feet);
  view.setResidents([]);
  view.fader.update(16, eye, feet);
  expect(plateGhosts().every((g) => !g.visible)).toBe(true);
  view.fader.update(200, null, feet);
  expect(shown()).toBe(0);
  view.dispose();
});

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

it('버텍스 컬러가 없는 장식 전구는 glb 재질의 색으로 켜진다(없으면 검게 나온다)', async () => {
  const bulb = new Mesh(
    new BoxGeometry(0.1, 0.1, 0.1),
    new MeshBasicMaterial({ color: '#ffe0a0' }),
  );
  bulb.name = 'deco_1_glow';
  (gltf.current as GLTF).scene.getObjectByName('deco_1')?.add(bulb);
  const view = await buildMap(engine, MAPS.parkseung);
  const shown = view.root.getObjectByName('deco_1_glow') as Mesh;
  const color = shown.geometry.getAttribute('color');
  expect(color?.count).toBe(shown.geometry.getAttribute('position').count);
  const { r, g, b } = bulb.material.color;
  expect(color.getX(0)).toBeCloseTo(r);
  expect(color.getY(0)).toBeCloseTo(g);
  expect(color.getZ(0)).toBeCloseTo(b);
  view.dispose();
});

it('모닥불의 굳은 불꽃은 빼고 움직이는 불을 그 자리에 두고, 떠날 때 해제한다', async () => {
  const scene = new Group();
  for (const kind of ['campfire', 'lamp']) {
    const node = new Group();
    node.name = kind;
    const glow = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    glow.name = `${kind}_glow`;
    node.add(glow);
    scene.add(node);
  }
  markShared(scene);
  gltf.current = { scene };
  const fire = MAPS.xmas.props.filter((p) => p.kind === 'campfire');
  const map = { ...MAPS.xmas, props: fire };
  const view = await buildMap(engine, map);
  expect(view.root.getObjectByName('PropsMerged_glow')).toBeUndefined();
  const [campfire, ...rest] = view.root.getObjectsByProperty('name', 'Campfire');
  expect(rest).toHaveLength(0);
  expect(campfire?.position).toMatchObject(fire[0]?.at ?? {});
  const meshes = (campfire?.children ?? []) as Mesh[];
  // 드로우콜 둘: 불꽃과 연기
  expect(meshes).toHaveLength(2);
  const freed = vi.fn();
  for (const m of meshes) {
    m.geometry.addEventListener('dispose', freed);
    (m.material as Material).addEventListener('dispose', freed);
  }
  view.dispose();
  expect(freed).toHaveBeenCalledTimes(4);
});

it('분신 씅질이 아치와 바닥 표시는 친구 마을로 지을 때만 있다', async () => {
  const names = (root: Group) =>
    ['Props_clone_gate', 'CloneGateMarker'].map((n) => root.getObjectByName(n) !== undefined);
  const plain = await buildMap(engine, MAPS.parkseung);
  expect(names(plain.root)).toEqual([false, false]);
  plain.dispose();
  const friend = await buildMap(engine, MAPS.parkseung, { friendVillage: true });
  expect(names(friend.root)).toEqual([true, true]);
  friend.dispose();
});
