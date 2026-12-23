import { expect, it } from 'vitest';
import { createPerchHop } from './perchHop';

it('처음 높이는 그대로, 바뀌면 솟았다가 새 높이에 내려앉는다', () => {
  const hop = createPerchHop();
  expect(hop(0.45, 16)).toBe(0.45);
  expect(hop(0.45, 16)).toBe(0.45);
  const down = Array.from({ length: 40 }, () => hop(0, 16));
  expect(Math.max(...down)).toBeGreaterThan(0.45);
  expect(down.at(-1)).toBe(0);
});
