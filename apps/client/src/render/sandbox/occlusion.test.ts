import {
  MAPS,
  PROP_FOOTPRINTS,
  VILLAGE_DECORATIONS,
  groundHeight,
  type PropKind,
  type Vec2,
} from '@psv/shared';
import type { Box3 } from 'three';
import { describe, expect, it } from 'vitest';
import { PROP_CAMERA_BLOCK } from './cameraBlock';
import { DECORATION_SHAPES, createSightLines, propShape } from './occlusion';
import { MAX_GHOSTS } from './propFader';
import { canStand } from './sandboxRules';

const map = MAPS.parkseung;
const sight = createSightLines();

const shapesOf = (kind: PropKind, m = map) =>
  m.props.filter((p) => p.kind === kind).map((p) => propShape(m, p));

/** at에 선 캐릭터를 yaw 쪽(0 = 남쪽, π = 북쪽) dist 거리에서 볼 때 shape가 가리는가 */
function hides(shape: readonly Box3[], at: Vec2, yaw: number, dist = 6.5, pitch = 0.32, m = map) {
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
  return sight.blockedBy(shape);
}

const EAST = Math.PI / 2;
const NORTH = Math.PI;

describe('소품 분류', () => {
  it('그대로 두는 소품은 계단(지형)과 뼈대뿐인 그네를 빼면 모두 허리 높이 아래다', () => {
    for (const kind of Object.keys(PROP_CAMERA_BLOCK) as PropKind[]) {
      if (PROP_CAMERA_BLOCK[kind] !== 'ignore' || kind === 'stairs' || kind === 'swing') continue;
      expect(PROP_FOOTPRINTS[kind].h, kind).toBeLessThanOrEqual(1);
    }
  });

  it('카메라를 당기는 소품은 모두 격자 안에 있다(격자 밖은 당기기 계산이 보지 않는다)', () => {
    for (const m of Object.values(MAPS))
      for (const p of m.props) {
        if (PROP_CAMERA_BLOCK[p.kind] !== 'pull') continue;
        for (const b of propShape(m, p)) {
          expect(Math.min(b.min.x, b.min.z), p.kind).toBeGreaterThanOrEqual(-1e-6);
          expect(b.max.x, p.kind).toBeLessThanOrEqual(m.widthCells * m.cellSize + 1e-6);
          expect(b.max.z, p.kind).toBeLessThanOrEqual(m.depthCells * m.cellSize + 1e-6);
        }
      }
  });

  it('모든 발전도 장식의 모양을 정해 두었다', () => {
    expect(Object.keys(DECORATION_SHAPES).sort()).toEqual(
      VILLAGE_DECORATIONS.map((d) => d.id).sort(),
    );
  });
});

describe('시선 판정', () => {
  const house = shapesOf('house_a')[0] ?? [];

  it('집 남쪽에 서서 북쪽에서 보면 가까이·멀리·집 안 카메라 모두 가린다', () => {
    const at = { x: 14.5, z: 11.4 };
    for (const dist of [1.5, 6.5, 10]) expect(hides(house, at, NORTH, dist), `${dist}`).toBe(true);
  });

  it('101동 북쪽 끝에서 북쪽 카메라로 보면 격자 밖 아파트가 가린다', () => {
    const m = MAPS.dong101;
    const [apt] = shapesOf('apt_101', m);
    let checked = 0;
    for (let x = 4.5; x < 44; x++)
      for (const z of [1.25, 1.75, 2.25]) {
        if (!canStand(m, x, z)) continue;
        checked++;
        expect(hides(apt ?? [], { x, z }, NORTH, 6.5, 0.32, m), `${x},${z}`).toBe(true);
        expect(hides(apt ?? [], { x, z }, 0, 6.5, 0.32, m)).toBe(false);
      }
    expect(checked).toBeGreaterThan(50);
  });

  it('차양이 튀어나온 집도 앞벽에 붙어 선 캐릭터를 가린 것으로 보지 않는다', () => {
    const c = map.props.find((p) => p.kind === 'house_c' && p.rotY === 0);
    if (!c) throw new Error('집이 없다');
    const at = { x: c.at.x, z: c.at.z + 3.75 };
    for (const yaw of [0, EAST]) expect(hides(propShape(map, c), at, yaw)).toBe(false);
    expect(hides(propShape(map, c), at, NORTH)).toBe(true);
  });

  it('벽에 붙어 서도 집이 등 뒤에 있으면 가리지 않는다', () => {
    const at = { x: 14.5, z: 11.26 };
    for (const dist of [1.5, 6.5, 10]) expect(hides(house, at, 0, dist)).toBe(false);
    expect(hides(house, at, EAST)).toBe(false);
  });

  it('탁 트인 도로에서는 아무것도 가리지 않는다', () => {
    const at = { x: 40, z: 20 };
    for (const p of map.props) expect(hides(propShape(map, p), at, EAST)).toBe(false);
  });

  it('나무는 수관과 줄기가 가리고, 전광판·석상·아치 가로대도 가린다', () => {
    const tree = shapesOf('tree')[0] ?? []; // (12.5, 13.5)
    expect(hides(tree, { x: 12.5, z: 15.5 }, NORTH)).toBe(true);
    expect(hides(tree, { x: 12.5, z: 14.3 }, NORTH, 1.5, 0.12)).toBe(true);
    expect(hides(shapesOf('billboard')[0] ?? [], { x: 95.5, z: 20 }, -EAST)).toBe(true);
    expect(hides(shapesOf('seungjil_statue')[0] ?? [], { x: 83.5, z: 16 }, NORTH)).toBe(true);
    expect(hides(shapesOf('gate_arch')[0] ?? [], { x: 10.5, z: 20 }, -EAST)).toBe(true);
  });

  it('아치 밑으로 보이면 가린 것이 아니다', () => {
    const arch = shapesOf('gate_arch')[0] ?? [];
    expect(hides(arch, { x: 7, z: 20 }, -EAST, 3, 0.12)).toBe(false);
  });
});

it('두 맵 어디에 서서 어느 쪽으로 멀리 당겨도 한 번에 가리는 소품이 유령 상한을 넘지 않는다', () => {
  let most = 0;
  for (const m of Object.values(MAPS)) {
    const shapes = m.props
      .filter((p) => PROP_CAMERA_BLOCK[p.kind] === 'fade')
      .map((p) => propShape(m, p));
    VILLAGE_DECORATIONS.forEach((d) => {
      const at = m.decorationSlots[d.slot];
      if (!at) return;
      shapes.push(
        (DECORATION_SHAPES[d.id] ?? []).map((b) => {
          const c = b.clone();
          for (const v of [c.min, c.max]) v.set(v.x + at.x, v.y, v.z + at.z);
          return c;
        }),
      );
    });
    for (let x = 0.5; x < m.widthCells; x += 2)
      for (let z = 0.5; z < m.depthCells; z += 2) {
        if (!canStand(m, x, z)) continue;
        for (let i = 0; i < 16; i++)
          for (const pitch of [0.12, 0.32]) {
            const n = shapes.filter((s) =>
              hides(s, { x, z }, (i * Math.PI) / 8, 10, pitch, m),
            ).length;
            most = Math.max(most, n);
          }
      }
  }
  expect(most).toBeGreaterThan(1);
  expect(most).toBeLessThanOrEqual(MAX_GHOSTS);
});
