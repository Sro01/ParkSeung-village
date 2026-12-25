import { MAPS } from '@psv/shared';
import { InstancedBufferGeometry } from 'three';
import { expect, test } from 'vitest';
import { createFootprints, isSnowy } from './footprints';

const map = MAPS.xmas;
const count = (f: ReturnType<typeof createFootprints>) =>
  f.mesh.geometry instanceof InstancedBufferGeometry ? f.mesh.geometry.instanceCount : -1;

test('빙판에는 발자국이 남지 않는다', () => {
  const ice = map.surfaces.find((s) => s.kind === 'ice')!;
  const middle = { x: (ice.min.x + ice.max.x) / 2, z: (ice.min.z + ice.max.z) / 2 };
  expect(isSnowy(map, middle)).toBe(false);
  expect(isSnowy(map, map.spawn)).toBe(true);
});

test('한 걸음마다 하나씩, 순간이동은 빼고, 상한까지만 찍는다', () => {
  const f = createFootprints(map);
  const { x, z } = map.spawn;
  f.walk('a', x, z);
  f.walk('a', x + 0.3, z);
  expect(count(f)).toBe(0);
  f.walk('a', x + 0.6, z);
  expect(count(f)).toBe(1);
  f.walk('a', x - 5, z);
  expect(count(f)).toBe(1);
  for (let i = 0; i < 400; i++) f.walk('b', x + (i % 2) * 0.6, z);
  expect(count(f)).toBe(160);
  f.dispose();
});
