import { describe, expect, it } from 'vitest';
import { MAPS, groundHeight, type Surface } from '@psv/shared';
import { PROP_CAMERA_BLOCK } from './cameraBlock';
import {
  INSTANCE_MIN_COUNT,
  PORTAL_PROP_KINDS,
  flattenSurfaces,
  gateMinigame,
  groundPlan,
  planPropBatches,
  roadCenterLines,
} from './mapPlan';

const area = (r: { min: { x: number; z: number }; max: { x: number; z: number } }) =>
  (r.max.x - r.min.x) * (r.max.z - r.min.z);

function kindAt(rects: ReturnType<typeof flattenSurfaces>, x: number, z: number) {
  const hits = rects.filter((r) => x > r.min.x && x < r.max.x && z > r.min.z && z < r.max.z);
  expect(hits.length).toBeLessThanOrEqual(1);
  return hits[0]?.kind ?? null;
}

describe('flattenSurfaces', () => {
  it('뒤에 온 사각형이 위에 덮이고 결과끼리 겹치지 않는다', () => {
    const rects = flattenSurfaces(MAPS.parkseung.surfaces);
    expect(rects.reduce((s, r) => s + area(r), 0)).toBeCloseTo(100 * 40);
    expect(kindAt(rects, 10, 20)).toBe('road');
    expect(kindAt(rects, 10, 16)).toBe('sidewalk');
    expect(kindAt(rects, 90, 20)).toBe('plaza');
    expect(kindAt(rects, 50, 5)).toBe('grass');
    expect(kindAt(rects, 99.5, 20)).toBe('grass');
  });

  it('같은 종류의 이웃 칸은 합쳐 사각형 수를 줄인다', () => {
    const surfaces: Surface[] = [
      { kind: 'grass', min: { x: 0, z: 0 }, max: { x: 10, z: 10 } },
      { kind: 'road', min: { x: 2, z: 2 }, max: { x: 4, z: 4 } },
    ];
    const rects = flattenSurfaces(surfaces);
    expect(rects.filter((r) => r.kind === 'road')).toHaveLength(1);
    expect(rects.reduce((s, r) => s + area(r), 0)).toBeCloseTo(100);
    expect(rects.length).toBeLessThanOrEqual(5);
  });

  it('추가 분할선에서 사각형을 자른다', () => {
    const rects = flattenSurfaces(
      [{ kind: 'grass', min: { x: 0, z: 0 }, max: { x: 10, z: 10 } }],
      [],
      [3, 7],
    );
    expect(rects).toHaveLength(3);
  });
});

describe('groundPlan', () => {
  it('101동: 계단 축의 꺾이는 선에서 나뉘어 모든 꼭짓점 높이가 groundHeight와 같다', () => {
    const map = MAPS.dong101;
    const plan = groundPlan(map);
    for (const q of plan.quads) {
      for (const [x, z] of [
        [q.min.x, q.min.z],
        [q.max.x, q.min.z],
        [q.min.x, q.max.z],
        [q.max.x, q.max.z],
      ] as const) {
        expect(q.heightAt(x, z)).toBeCloseTo(groundHeight(map, { x, z }));
      }
      // 사각형 안쪽 점도 평면 위에 있다(꺾이는 선이 사각형을 가로지르지 않음)
      const cx = (q.min.x + q.max.x) / 2;
      const cz = (q.min.z + q.max.z) / 2;
      expect(q.heightAt(cx, cz)).toBeCloseTo(groundHeight(map, { x: cx, z: cz }));
    }
    expect(plan.quads.some((q) => q.kind === 'slope')).toBe(true);
  });

  it('맵 가장자리를 따라 바깥 바닥까지 내려가는 벽을 만든다(윗단 2.4m 절벽)', () => {
    const plan = groundPlan(MAPS.dong101);
    const north = plan.skirts.filter((s) => s.a.z === 0 && s.b.z === 0);
    expect(north.length).toBeGreaterThan(0);
    expect(north.every((s) => s.topA === 2.4 && s.topB === 2.4)).toBe(true);
    const flat = groundPlan(MAPS.parkseung);
    expect(flat.skirts.every((s) => s.topA === 0 && s.topB === 0)).toBe(true);
  });
});

describe('roadCenterLines', () => {
  it('박승마을 도로 가운데(z=20)에 동서로 한 줄', () => {
    const lines = roadCenterLines(MAPS.parkseung.surfaces);
    expect(lines).toHaveLength(1);
    const [line] = lines;
    expect(line?.min.x).toBe(0);
    expect(line?.max.x).toBe(78);
    expect(((line?.min.z ?? 0) + (line?.max.z ?? 0)) / 2).toBeCloseTo(20);
  });
});

describe('planPropBatches', () => {
  it('반복 소품은 인스턴싱, 적은 것은 병합, 포털 소품은 따로', () => {
    const plan = planPropBatches(MAPS.parkseung.props);
    const instanced = new Map(plan.instanced.map((b) => [b.kind, b.props.length]));
    expect(instanced.get('fence')).toBe(136);
    expect(instanced.get('tree')).toBe(27);
    expect(instanced.get('lamp')).toBe(17);
    expect(instanced.get('flowerbed')).toBe(11);
    for (const [kind, n] of instanced)
      if (PROP_CAMERA_BLOCK[kind] !== 'fade') expect(n).toBeGreaterThanOrEqual(INSTANCE_MIN_COUNT);
    expect(new Set(plan.merged.map((p) => p.kind))).toEqual(new Set(['bench']));
    expect(plan.portal.map((p) => p.kind)).toEqual(['sign_dong101']);
    expect(plan.merged.some((p) => PORTAL_PROP_KINDS.has(p.kind))).toBe(false);
    const total =
      plan.merged.length + plan.portal.length + [...instanced.values()].reduce((a, b) => a + b, 0);
    expect(total).toBe(MAPS.parkseung.props.length);
  });

  it('반투명해질 수 있는 소품은 하나뿐이어도 인스턴싱해 따로 숨길 수 있다', () => {
    for (const map of Object.values(MAPS)) {
      const plan = planPropBatches(map.props);
      expect(plan.merged.filter((p) => PROP_CAMERA_BLOCK[p.kind] === 'fade')).toEqual([]);
    }
    const one = planPropBatches([{ kind: 'house_a', at: { x: 5, z: 5 }, rotY: 0 }]);
    expect(one.instanced.map((b) => b.kind)).toEqual(['house_a']);
  });

  it('101동 표지판도 포털 소품이다', () => {
    const plan = planPropBatches(MAPS.dong101.props);
    expect(plan.portal.map((p) => p.kind)).toEqual(['sign_parkseung']);
  });
});

describe('gateMinigame', () => {
  it('입구 아치마다 그 자리의 미니게임을 찾는다', () => {
    const map = MAPS.parkseung;
    const gates = map.props.filter((p) => p.kind === 'minigame_gate');
    expect(gates.map((g) => gateMinigame(map, g))).toEqual([
      'flee366',
      'findSeungjil',
      'patChallenge',
    ]);
  });
});
