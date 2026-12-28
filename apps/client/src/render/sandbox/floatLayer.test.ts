import { PerspectiveCamera } from 'three';
import { expect, it } from 'vitest';
import { createFloatLayer, placeFloat, placeTip, type Box, type HudLayout } from './floatLayer';

const area: Box = { x0: 12, y0: 64, x1: 832, y1: 378 };
const size = { w: 80, h: 44 };
const fan: Box = { x0: 688, y0: 234, x1: 844, y1: 390 };

it('화면 밖이면 가장자리 안으로 가두고, 겹치지 않으면 옮기지 않는다', () => {
  expect(placeFloat({ x: 400, y: 200 }, size, area, [fan], null)).toMatchObject({ x: 400, y: 200 });
  expect(placeFloat({ x: -300, y: 900 }, size, area, [fan], null)).toMatchObject({ x: 12, y: 334 });
  expect(placeFloat({ x: 400, y: -50 }, size, area, [fan], null)).toMatchObject({ x: 400, y: 64 });
});

it('겹치면 옆으로 밀지 않고 바로 위로, 위에 자리가 없으면 바로 아래로 비킨다', () => {
  expect(placeFloat({ x: 700, y: 300 }, size, area, [fan], null)).toMatchObject({ x: 700, y: 190 });
  const minimap: Box = { x0: 624, y0: -8, x1: 852, y1: 170 };
  expect(placeFloat({ x: 700, y: 80 }, size, area, [minimap, fan], null)).toMatchObject({
    x: 700,
    y: 170,
  });
  // 앞선 두 버튼이 이어져 있으면 둘 다 넘는다
  const stack: Box[] = [
    { x0: 390, y0: 200, x1: 490, y1: 260 },
    { x0: 390, y0: 150, x1: 490, y1: 210 },
  ];
  expect(placeFloat({ x: 400, y: 220 }, size, area, stack, null)).toMatchObject({ x: 400, y: 106 });
});

it('실제 크기로 잰 접은 미니맵과 시점 버튼 사이에 놓고, 줄이 꽉 차면 누름이 겹치지 않는 빈 줄까지만 가둔다', () => {
  // 667×320: 미니맵 146×60, 시점 버튼 44×44, 부채꼴 148(모두 8px 넓힌 값)
  const small: Box = { x0: 12, y0: 64, x1: 655, y1: 308 };
  const pill = { w: 90, h: 30 };
  const view: Box = { x0: 551, y0: 110, x1: 611, y1: 170 };
  const corner: Box = { x0: 511, y0: 164, x1: 675, y1: 328 };
  const minimap: Box = { x0: 501, y0: 4, x1: 663, y1: 80 };
  const want = { x: 560, y: 120 };
  expect(placeFloat(want, pill, small, [minimap, view, corner], null)).toMatchObject({
    x: 560,
    y: 80,
  });
  const taller = { ...minimap, y1: 118 };
  const at = placeFloat(want, pill, small, [taller, view, corner], null);
  expect(at).toMatchObject({ x: 461, y: 120 });
  // 가둔 자리는 이어져서, 줄이 비는 곳까지 오면 그대로 물건을 따라간다
  expect(placeFloat({ x: 460, y: 120 }, pill, small, [taller, view, corner], at)).toMatchObject({
    x: 460,
    y: 120,
  });
});

it('펼친 미니맵 밑에 깔리지 않는다', () => {
  const large: Box = { x0: 522, y0: 4, x1: 840, y1: 142 };
  expect(placeFloat({ x: 600, y: 90 }, size, area, [large, fan], null)).toMatchObject({
    x: 600,
    y: 142,
  });
});

it('HUD 경계에서 흔들려도 위아래로 오가지 않는다', () => {
  const block: Box = { x0: 640, y0: 60, x1: 852, y1: 164 };
  const ys: number[] = [];
  let prev = null;
  // 옆 경계(x = 560)를 넘나든다
  for (const x of [559, 564, 560, 556, 565, 550]) {
    prev = placeFloat({ x, y: 108 }, size, area, [block], prev);
    ys.push(prev.y);
  }
  expect(ys).toEqual([108, 164, 164, 164, 164, 164]);
  expect(placeFloat({ x: 530, y: 108 }, size, area, [block], prev).y).toBe(108);
  // 아래 경계(y = 200)를 넘나들어도 위로 넘어가지 않는다
  const low: Box = { x0: 380, y0: 150, x1: 500, y1: 200 };
  prev = placeFloat({ x: 400, y: 203 }, size, area, [low], null);
  for (const y of [198, 202, 180, 201]) {
    prev = placeFloat({ x: 400, y }, size, area, [low], prev);
    expect(prev.y).toBeGreaterThanOrEqual(200);
  }
});

it('까닭은 위·아래·옆 중 빈 쪽에 화면 안으로 놓고, 놓인 쪽이 비어 있으면 지킨다', () => {
  const tip = { w: 200, h: 26 };
  const button: Box = { x0: 400, y0: 200, x1: 480, y1: 230 };
  const above: Box = { x0: 300, y0: 150, x1: 600, y1: 196 };
  const below: Box = { x0: 300, y0: 234, x1: 600, y1: 300 };
  expect(placeTip(button, tip, area, [], null)).toEqual({ x: 340, y: 168, side: 'above' });
  expect(placeTip(button, tip, area, [above], null)).toEqual({ x: 340, y: 236, side: 'below' });
  expect(placeTip(button, tip, area, [], 'below').side).toBe('below');
  expect(placeTip(button, tip, area, [above, below], null)).toEqual({
    x: 194,
    y: 202,
    side: 'left',
  });
  const corner: Box = { x0: 752, y0: 64, x1: 832, y1: 94 };
  expect(placeTip(corner, tip, area, [], null)).toEqual({ x: 632, y: 100, side: 'below' });
});

it('까닭 줄이 붙어도 버튼은 그대로이고, HUD를 새로 재면 비켜 간다', () => {
  const sized = (w: number, h: number) => {
    const el = document.createElement('div');
    Object.defineProperty(el, 'offsetWidth', { value: w });
    Object.defineProperty(el, 'offsetHeight', { value: h });
    return el;
  };
  const el = sized(80, 44);
  const root: Box = { x0: 0, y0: 0, x1: 844, y1: 390 };
  let hud: HudLayout = { root, chat: null, blocks: [] };
  const layer = createFloatLayer(
    new PerspectiveCamera(50, 844 / 390, 0.1, 100),
    () => el,
    () => hud,
  );
  const view = { width: 844, height: 390 };
  layer.set([{ key: 'a', kind: 'sit', target: 'a:0', x: 0, y: 0, z: -5 }]);
  layer.update(view);
  const tip = sized(200, 26);
  tip.dataset.floatTip = '';
  el.append(tip);
  layer.update(view);
  expect(el.style.transform).toBe('translate3d(382px, 151px, 0px)');
  expect(tip.style.transform).toBe('translate3d(-60px, -32px, 0px)');
  hud = { root, chat: null, blocks: [{ x0: 300, y0: 100, x1: 500, y1: 180 }] };
  layer.update(view);
  expect(el.style.transform).toBe('translate3d(382px, 188px, 0px)');
});

it('물건 위에 놓고, 옆으로 벗어나거나 카메라 뒤로 가면 그쪽 가장자리에 남기고, 새로 걸린 요소에도 다시 쓴다', () => {
  const camera = new PerspectiveCamera(50, 844 / 390, 0.1, 100);
  const make = () => {
    const el = document.createElement('div');
    Object.defineProperty(el, 'offsetWidth', { value: size.w });
    Object.defineProperty(el, 'offsetHeight', { value: size.h });
    return el;
  };
  const layout = { root: { x0: 0, y0: 0, x1: 844, y1: 390 }, chat: null, blocks: [] };
  let el = make();
  const layer = createFloatLayer(
    camera,
    () => el,
    () => layout,
  );
  const float = { key: 'a', kind: 'sit', target: 'a:0', x: 0, y: 0 } as const;
  const view = { width: 844, height: 390 };
  layer.set([{ ...float, z: -5 }]);
  layer.update(view);
  expect(el.style.transform).toBe('translate3d(382px, 151px, 0px)');
  el = make();
  layer.update(view);
  expect(el.style.transform).toBe('translate3d(382px, 151px, 0px)');
  const right = 844 - size.w;
  layer.set([{ ...float, x: 50, z: -5 }]);
  layer.update(view);
  expect(el.style.transform).toBe(`translate3d(${right}px, 151px, 0px)`);
  layer.set([{ ...float, x: 2, z: 5 }]);
  layer.update(view);
  expect(el.style.transform).toBe(`translate3d(${right}px, 151px, 0px)`);
  // 바로 뒤에서 조금 흔들려도 반대쪽으로 튀지 않고, 넉넉히 넘어가면 옮긴다
  layer.set([{ ...float, x: -0.2, z: 5 }]);
  layer.update(view);
  expect(el.style.transform).toBe(`translate3d(${right}px, 151px, 0px)`);
  layer.set([{ ...float, x: -3, z: 5 }]);
  layer.update(view);
  expect(el.style.transform).toBe('translate3d(0px, 151px, 0px)');
});
