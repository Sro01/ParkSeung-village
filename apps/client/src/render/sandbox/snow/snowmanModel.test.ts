import { SNOWMAN_PARTS, SNOWMEN_MAX, type SnowmanLook, type SnowmanSlot } from '@psv/shared';
import { expect, test } from 'vitest';
import { buildSnowman, FINE_SNOWMEN, tierHeights } from './snowmanModel';

const BARE: SnowmanLook = { face: '', hat: '', scarf: '', arms: '' };
const BALLS = [0.6, 0.45, 0.32];
const triangles = (look: SnowmanLook, fine: boolean) =>
  buildSnowman(BALLS, look, fine).getAttribute('position').count / 3;

/** 자리마다 가장 무거운 것으로 다 꾸민 눈사람 */
function heaviest(fine: boolean): number {
  const bare = triangles(BARE, fine);
  let total = bare;
  for (const slot of Object.keys(SNOWMAN_PARTS) as SnowmanSlot[])
    total += Math.max(
      ...SNOWMAN_PARTS[slot].map(({ id }) => triangles({ ...BARE, [slot]: id }, fine) - bare),
    );
  return total;
}

test('꾸미기 항목마다 가까이서도 멀리서도 모양이 더해진다', () => {
  for (const fine of [true, false])
    for (const slot of Object.keys(SNOWMAN_PARTS) as SnowmanSlot[])
      for (const { id } of SNOWMAN_PARTS[slot])
        if (id !== '')
          expect(triangles({ ...BARE, [slot]: id }, fine), `${slot}/${id}`).toBeGreaterThan(
            triangles(BARE, fine),
          );
});

test('방에 가득 찬 눈사람이 모두 가장 무겁게 꾸며도 합쳐 삼각형 8천 개 안쪽', () => {
  const all = heaviest(true) * FINE_SNOWMEN + heaviest(false) * (SNOWMEN_MAX - FINE_SNOWMEN);
  expect(all).toBeLessThanOrEqual(8000);
});

test('단은 아래에서 위로 얹히고 바닥을 뚫지 않는다', () => {
  const [a = 0, b = 0, c = 0] = tierHeights(BALLS);
  expect(b).toBeGreaterThan(a + 0.6);
  expect(c).toBeGreaterThan(b + 0.45);
  const box = buildSnowman(BALLS, BARE, true).boundingBox!;
  expect(box.min.y).toBeGreaterThan(-0.08);
});
