import { SNOWMAN_PARTS, type SnowmanLook, type SnowmanSlot } from '@psv/shared';
import { expect, test } from 'vitest';
import { buildSnowman, tierHeights } from './snowmanModel';

const BARE: SnowmanLook = { face: '', hat: '', scarf: '', arms: '' };
const BALLS = [0.6, 0.45, 0.32];

test('꾸미기 항목마다 모양이 더해지고 삼각형은 2천 개를 넘지 않는다', () => {
  const bare = buildSnowman(BALLS, BARE);
  const n = bare.getAttribute('position').count;
  for (const slot of Object.keys(SNOWMAN_PARTS) as SnowmanSlot[])
    for (const { id } of SNOWMAN_PARTS[slot]) {
      if (id === '') continue;
      const g = buildSnowman(BALLS, { ...BARE, [slot]: id });
      const count = g.getAttribute('position').count;
      expect(count, `${slot}/${id}`).toBeGreaterThan(n);
      expect(count / 3, `${slot}/${id}`).toBeLessThan(2000);
    }
});

test('가장 많이 꾸민 눈사람도 삼각형 2500개 안쪽', () => {
  const g = buildSnowman(BALLS, { face: 'cat', hat: 'santa', scarf: 'stripe', arms: 'mitten' });
  expect(g.getAttribute('position').count / 3).toBeLessThan(2500);
});

test('단은 아래에서 위로 얹히고 바닥을 뚫지 않는다', () => {
  const [a = 0, b = 0, c = 0] = tierHeights(BALLS);
  expect(b).toBeGreaterThan(a + 0.6);
  expect(c).toBeGreaterThan(b + 0.45);
  const box = buildSnowman(BALLS, BARE).boundingBox!;
  expect(box.min.y).toBeGreaterThan(-0.08);
});
