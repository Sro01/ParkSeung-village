import { PerspectiveCamera } from 'three';
import { expect, it } from 'vitest';
import { createFloatLayer, placeFloat, type Box } from './floatLayer';

const area: Box = { x0: 12, y0: 64, x1: 832, y1: 378 };
const size = { w: 80, h: 44 };
const cluster: Box = { x0: 642, y0: 258, x1: 844, y1: 390 };
const apart = (p: { x: number; y: number }, b: Box) =>
  p.x + size.w <= b.x0 || p.x >= b.x1 || p.y + size.h <= b.y0 || p.y >= b.y1;

it('화면 밖이면 안쪽으로, 오른쪽 아래 버튼과 겹치면 가장 가까운 빈 곳으로 민다', () => {
  expect(placeFloat({ x: 400, y: 200 }, size, area, [cluster], null)).toEqual({ x: 400, y: 200 });
  expect(placeFloat({ x: -300, y: 900 }, size, area, [cluster], null)).toEqual({ x: 12, y: 334 });
  const pushed = placeFloat({ x: 700, y: 240 }, size, area, [cluster], null);
  expect(apart(pushed, cluster)).toBe(true);
  expect(pushed.x).toBe(700);
});

it('같은 곳에 놓일 두 버튼은 벌리고, 비슷하면 지난 프레임의 쪽에 남는다', () => {
  const first: Box = { x0: 400, y0: 200, x1: 480, y1: 244 };
  for (const [prevX, x] of [
    [300, 312],
    [500, 488],
  ] as const) {
    const flat: Box = { x0: 12, y0: 200, x1: 832, y1: 244 };
    const p = placeFloat({ x: 400, y: 200 }, size, flat, [first], { x: prevX, y: 200 });
    expect(p).toEqual({ x, y: 200 });
  }
});

it('물건 위에 놓고, 카메라 뒤로 가면 숨기고, 새로 걸린 요소에도 다시 쓴다', () => {
  const camera = new PerspectiveCamera(50, 844 / 390, 0.1, 100);
  const make = () => {
    const el = document.createElement('div');
    Object.defineProperty(el, 'offsetWidth', { value: size.w });
    Object.defineProperty(el, 'offsetHeight', { value: size.h });
    return el;
  };
  let el = make();
  const layer = createFloatLayer(
    camera,
    () => el,
    () => [null],
  );
  const float = { key: 'a', kind: 'sit', target: 'a:0', x: 0, y: 0 } as const;
  const view = { width: 844, height: 390 };
  layer.set([{ ...float, z: -5 }]);
  layer.update(view);
  expect(el.style.transform).toBe('translate3d(382px, 151px, 0px)');
  el = make();
  layer.update(view);
  expect(el.style.transform).toBe('translate3d(382px, 151px, 0px)');
  // 화면 옆으로 벗어나면 가구 버튼은 가장자리에 남고 씅질이 버튼은 숨는다
  layer.set([{ ...float, x: 50, z: -5 }]);
  layer.update(view);
  expect(el.style.transform).not.toContain('-200vw');
  layer.set([{ ...float, kind: 'cat', x: 50, z: -5 }]);
  layer.update(view);
  expect(el.style.transform).toContain('-200vw');
  layer.set([{ ...float, z: 5 }]);
  layer.update(view);
  expect(el.style.transform).toContain('-200vw');
});
