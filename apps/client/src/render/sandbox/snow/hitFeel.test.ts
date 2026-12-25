import { PerspectiveCamera } from 'three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createHitFeel } from './hitFeel';

const vibrate = vi.fn();
let calm = false;
beforeEach(() => {
  vibrate.mockClear();
  calm = false;
  vi.stubGlobal('navigator', { vibrate });
  vi.stubGlobal('matchMedia', () => ({ matches: calm }));
});
afterEach(() => vi.unstubAllGlobals());

/** 맞은 뒤 프레임마다 카메라가 제자리에서 벗어난 거리 */
function struckFrames(): number[] {
  const feel = createHitFeel();
  const camera = new PerspectiveCamera();
  feel.update(0, 5, camera, 16);
  return Array.from({ length: 15 }, () => {
    camera.position.set(0, 0, 0);
    feel.update(1, 5, camera, 16);
    return camera.position.length();
  });
}

it('맞으면 한 번 떨리고 카메라가 0.15초쯤 약하게 흔들리다 멈춘다', () => {
  const moved = struckFrames();
  expect(vibrate.mock.calls).toEqual([[35]]);
  expect(Math.max(...moved)).toBeGreaterThan(0.01);
  expect(Math.max(...moved)).toBeLessThan(0.05);
  expect(moved.slice(10)).toEqual([0, 0, 0, 0, 0]);
});

it('움직임을 줄이도록 한 기기에서는 흔들리지 않는다', () => {
  calm = true;
  expect(Math.max(...struckFrames())).toBe(0);
});

it('맞히면 아주 짧게 떨리고, 들어오기 전 횟수로는 떨지 않는다', () => {
  const feel = createHitFeel();
  const camera = new PerspectiveCamera();
  feel.update(0, 7, camera, 16);
  expect(vibrate).not.toHaveBeenCalled();
  feel.update(0, 8, camera, 16);
  expect(vibrate.mock.calls).toEqual([[12]]);
});
