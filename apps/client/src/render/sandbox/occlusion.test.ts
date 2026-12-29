// @vitest-environment node
import { readFileSync } from 'node:fs';
import { canStand } from '@psv/game-core';
import {
  MAPS,
  PROP_FOOTPRINTS,
  VILLAGE_DECORATIONS,
  groundHeight,
  type MapDef,
  type MapProp,
  type PropKind,
  type Vec2,
} from '@psv/shared';
import { Matrix4, Mesh, type Group } from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { createBlocker, createBodySight, HEADROOM_ROWS, type Blocker } from './occlusion';
import { MAX_GHOSTS } from './propFader';
import { PROP_FADES } from './propFades';

async function props(id: 'parkseung' | 'dong101'): Promise<Group> {
  const file = readFileSync(new URL(`../../../public/models/props-${id}.glb`, import.meta.url));
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const { scene } = await loader.parseAsync(new Uint8Array(file).buffer, '');
  return scene;
}
const models = { parkseung: await props('parkseung'), dong101: await props('dong101') };

/** 실제 소품 모델을 맵 자리에 놓은 것 */
function place(m: MapDef, name: string, at: Vec2, rotY = 0): Blocker[] {
  const world = new Matrix4().makeRotationY(rotY).setPosition(at.x, groundHeight(m, at), at.z);
  const node = models[m.id as keyof typeof models].getObjectByName(name);
  return (node?.children ?? [])
    .filter((o) => o instanceof Mesh && o.name.endsWith('_body'))
    .map((o) => {
      o.updateMatrix();
      return createBlocker((o as Mesh).geometry, world.clone().multiply(o.matrix));
    });
}
const placeProp = (m: MapDef, p: MapProp) => place(m, p.kind, p.at, p.rotY);

const map = MAPS.parkseung;
const body = createBodySight();
const firstOf = (kind: PropKind, m = map) => {
  const p = m.props.find((q) => q.kind === kind);
  if (!p) throw new Error(`${kind}이 없다`);
  return placeProp(m, p);
};

/** at에 선 캐릭터를 yaw 쪽(0 = 남쪽, π = 북쪽) dist 거리에서 볼 때 가려지는 몸의 점 수(12개 중) */
function hidden(
  prop: readonly Blocker[],
  at: Vec2,
  yaw: number,
  dist = 6.5,
  pitch = 0.32,
  m = map,
  sight = body,
) {
  const ground = groundHeight(m, at);
  const flat = Math.cos(pitch) * dist;
  sight.aim(
    {
      x: at.x + Math.sin(yaw) * flat,
      y: ground + 1.3 + Math.sin(pitch) * dist,
      z: at.z + Math.cos(yaw) * flat,
    },
    { x: at.x, y: ground, z: at.z },
  );
  return sight.hiddenBy(prop);
}

const EAST = Math.PI / 2;
const NORTH = Math.PI;

// 허리보다 높아도 반투명하게 하지 않는 것: 지형, 뼈대나 전구 줄뿐이라 뒤가 보이는 것, 폭이 좁아 한 걸음이면 비켜나는 것
const TALL_BUT_SOLID: ReadonlySet<PropKind> = new Set<PropKind>([
  'stairs',
  'swing',
  'light_arch',
  'light_deer',
  'light_star',
  'light_snowflake',
  'light_gift',
  'candy_cane',
  'fort_flag_red',
  'fort_flag_green',
  'gift_pile',
  'campfire',
  'snow_wall_low',
  'firewood',
  'dress_up_cart',
  'snowman_dad',
  'snowman_mom',
  'snowman_kid',
  'reindeer',
  'snow_pine_s',
]);

it('반투명해지지 않는 소품은 정해 둔 것을 빼면 모두 허리 높이 아래다', () => {
  for (const kind of Object.keys(PROP_FADES) as PropKind[]) {
    if (PROP_FADES[kind] || TALL_BUT_SOLID.has(kind)) continue;
    expect(PROP_FOOTPRINTS[kind].h, kind).toBeLessThanOrEqual(1);
  }
});

describe('실제 모델로 잰 가림', () => {
  const house = placeProp(
    map,
    map.props.find((p) => p.kind === 'house_a' && p.at.x === 14.5) as MapProp,
  );

  it('집 남쪽에 서서 북쪽에서 보면 가까이·멀리·집 안 카메라 모두 몸이 다 가린다', () => {
    const at = { x: 14.5, z: 11.4 };
    for (const dist of [1.5, 6.5, 10]) expect(hidden(house, at, NORTH, dist), `${dist}`).toBe(12);
  });

  it('벽에 붙어 서도 집이 등 뒤에 있으면 가리지 않는다', () => {
    const at = { x: 14.5, z: 11.4 };
    for (const dist of [1.5, 6.5, 10]) expect(hidden(house, at, 0, dist)).toBe(0);
    expect(hidden(house, at, EAST)).toBe(0);
  });

  it('101동 북쪽 끝에서 북쪽 카메라로 보면 격자 밖 아파트가 가린다', () => {
    const m = MAPS.dong101;
    const apt = firstOf('apt_101', m);
    let checked = 0;
    for (let x = 4.5; x < 44; x++)
      for (const z of [1.25, 1.75, 2.25]) {
        if (!canStand(m, x, z)) continue;
        checked++;
        expect(hidden(apt, { x, z }, NORTH, 6.5, 0.32, m), `${x},${z}`).toBeGreaterThanOrEqual(9);
        expect(hidden(apt, { x, z }, 0, 6.5, 0.32, m)).toBe(0);
      }
    expect(checked).toBeGreaterThan(50);
  });

  it('나무 앞이나 옆에 바짝 서도 가리지 않고, 뒤에 서야 가린다', () => {
    const c = { x: 12.5, z: 13.5 };
    const tree = place(map, 'tree', c);
    // 카메라가 남쪽. 줄기가 등 뒤나 옆에 있는 자리들
    for (const pitch of [0.12, 0.32, 0.6])
      for (const [dx, dz] of [
        [0, 0.6],
        [0.6, 0.3],
        [-0.8, 0],
        [0, 1.2],
      ] as const)
        expect(
          hidden(tree, { x: c.x + dx, z: c.z + dz }, 0, 6.5, pitch),
          `${dx},${dz} ${pitch}`,
        ).toBeLessThan(3);
    expect(hidden(tree, { x: 12.5, z: 15.5 }, NORTH)).toBeGreaterThanOrEqual(3);
    expect(hidden(tree, { x: 12.5, z: 14.3 }, NORTH, 1.5, 0.12)).toBeGreaterThanOrEqual(3);
  });

  it('전광판·석상·아치 가로대는 가리고, 아치 밑으로 보이면 가린 것이 아니다', () => {
    // 낮은 카메라로는 화면 밑으로 몸이 다 보인다
    const billboard = firstOf('billboard');
    expect(hidden(billboard, { x: 95.5, z: 20 }, -EAST)).toBe(0);
    expect(hidden(billboard, { x: 95.5, z: 20 }, -EAST, 6.5, 0.8)).toBeGreaterThanOrEqual(3);
    expect(hidden(firstOf('seungjil_statue'), { x: 83.5, z: 16 }, NORTH)).toBeGreaterThanOrEqual(3);
    const arch = firstOf('gate_arch');
    expect(hidden(arch, { x: 10.5, z: 20 }, -EAST)).toBeGreaterThanOrEqual(3);
    expect(hidden(arch, { x: 7, z: 20 }, -EAST, 3, 0.12)).toBe(0);
  });

  it('마을에 들어서는 자리에서는 등 뒤 입구 아치의 간판이 머리 위를 덮는다. 걸어 나가면 비킨다', () => {
    const arch = firstOf('gate_arch');
    const headroom = createBodySight(HEADROOM_ROWS);
    const over = (x: number) =>
      hidden(arch, { x, z: map.spawn.z }, -EAST, 6.5, 0.32, map, headroom);
    expect(hidden(arch, map.spawn, -EAST)).toBeLessThan(3);
    expect(over(map.spawn.x)).toBeGreaterThanOrEqual(3);
    expect(over(map.spawn.x + 5)).toBe(0);
  });

  it('기둥·가로등·주차된 차 뒤에 서면 가리고, 앞에 서면 가리지 않는다', () => {
    const m = MAPS.dong101;
    for (const kind of ['pillar', 'lamp', 'parking_car'] as const) {
      const prop = place(m, kind, { x: 20, z: 40 });
      const back = PROP_FOOTPRINTS[kind].d / 2 + 0.4;
      // 차는 낮아서 다리와 허리만 가린다
      expect(
        hidden(prop, { x: 20, z: 40 + back }, NORTH, 6.5, 0.2, m),
        kind,
      ).toBeGreaterThanOrEqual(3);
      expect(hidden(prop, { x: 20, z: 40 - back }, NORTH, 6.5, 0.2, m), kind).toBe(0);
    }
  });

  it('탁 트인 도로에서는 아무것도 가리지 않는다', () => {
    for (const p of map.props) expect(hidden(placeProp(map, p), { x: 40, z: 20 }, EAST)).toBe(0);
  });
});

// 모든 맵의 모든 자리를 훑어 오래 걸린다
it('두 맵 어디에 서서 어느 쪽으로 멀리 당겨도 한 번에 가리는 소품이 유령 상한을 넘지 않는다', () => {
  let most = 0;
  for (const m of Object.values(MAPS)) {
    if (!(m.id in models)) continue;
    const all = m.props.filter((p) => PROP_FADES[p.kind]);
    const blockers = all.map((p) => placeProp(m, p));
    for (const d of VILLAGE_DECORATIONS) {
      const at = m.decorationSlots[d.slot];
      if (at) blockers.push(place(m, d.id, at));
    }
    for (let x = 0.5; x < m.widthCells; x += 3)
      for (let z = 0.5; z < m.depthCells; z += 3) {
        if (!canStand(m, x, z)) continue;
        for (let i = 0; i < 16; i++)
          for (const pitch of [0.12, 0.32]) {
            const n = blockers.filter(
              (b) => hidden(b, { x, z }, (i * Math.PI) / 8, 10, pitch, m) >= 3,
            ).length;
            most = Math.max(most, n);
          }
      }
  }
  expect(most).toBeGreaterThan(1);
  expect(most).toBeLessThanOrEqual(MAX_GHOSTS);
}, 20_000);
