import { SNOWMEN_MAX } from '@psv/shared';
import { Matrix4 } from 'three';
import { expect, test } from 'vitest';
import { buildSnowman, FINE_SNOWMEN } from './snowmanModel';
import { createSnowmenBuffer } from './snowmenBuffer';

const LOOK = { face: 'cat', hat: 'santa', scarf: 'stripe', arms: 'mitten' };
const model = (fine: boolean) => buildSnowman([0.6, 0.45, 0.32], LOOK, fine);
const size = (fine: boolean) => model(fine).getAttribute('position').count;

test('가까운 둘만 자세히 그리고, 치우면 그 자리를 다시 쓴다', () => {
  const buffer = createSnowmenBuffer();
  const stand = (x: number, slot = -1) =>
    buffer.write(slot, model(true), model(false), new Matrix4().makeTranslation(x, 0, 0), {
      x,
      z: 0,
    });
  const drawn = () => buffer.mesh.geometry.drawRange.count;
  const slots = Array.from({ length: SNOWMEN_MAX }, (_, i) => stand(i * 3));
  expect(new Set(slots).size).toBe(SNOWMEN_MAX);
  expect(stand(99)).toBe(-1);

  buffer.focus({ x: 0, z: 0 });
  const full = size(true) * FINE_SNOWMEN + size(false) * (SNOWMEN_MAX - FINE_SNOWMEN);
  expect(drawn()).toBe(full);
  // 가까운 눈사람의 자세한 모양이 그 자리에 있다
  expect(buffer.mesh.geometry.boundingBox?.max.x).toBeGreaterThan((SNOWMEN_MAX - 1) * 3);

  buffer.remove(slots[0]!);
  buffer.focus({ x: 0, z: 0 });
  expect(drawn()).toBe(full - size(false));
  expect(stand(1)).toBe(slots[0]);
  for (const s of slots) buffer.remove(s);
  expect(buffer.mesh.visible).toBe(false);
  buffer.dispose();
});
