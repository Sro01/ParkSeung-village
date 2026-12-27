import { Matrix4, Vector4, type Camera } from 'three';
import { sameFloats, type FloatSpot } from './sandboxRules';

interface Point {
  x: number;
  y: number;
}

interface Size {
  w: number;
  h: number;
}

/** 왼쪽 위·오른쪽 아래(px) */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

// 버튼끼리, 버튼과 비켜 갈 곳 사이
const GAP = 8;
// 옮길 자리가 둘 이상 비슷하면 지금 있는 쪽에 남는다(카메라가 조금 돌 때마다 좌우로 튀지 않게)
const STAY = 0.5;

const overlaps = (p: Point, { w, h }: Size, b: Box) =>
  p.x < b.x1 + GAP && p.x + w > b.x0 - GAP && p.y < b.y1 + GAP && p.y + h > b.y0 - GAP;

export function placeFloat(
  want: Point,
  size: Size,
  area: Box,
  blocks: readonly Box[],
  prev: Point | null,
): Point {
  const fit = (x: number, y: number): Point => ({
    x: Math.max(area.x0, Math.min(area.x1 - size.w, x)),
    y: Math.max(area.y0, Math.min(area.y1 - size.h, y)),
  });
  const first = fit(want.x, want.y);
  const free = (p: Point) => !blocks.some((b) => overlaps(p, size, b));
  if (free(first)) return first;
  const xs = [first.x, ...blocks.flatMap((b) => [b.x0 - GAP - size.w, b.x1 + GAP])];
  const ys = [first.y, ...blocks.flatMap((b) => [b.y0 - GAP - size.h, b.y1 + GAP])];
  let best = first;
  let bestCost = Infinity;
  for (const x of xs) {
    for (const y of ys) {
      const p = fit(x, y);
      if (!free(p)) continue;
      const cost =
        Math.hypot(p.x - first.x, p.y - first.y) +
        (prev ? STAY * Math.hypot(p.x - prev.x, p.y - prev.y) : 0);
      if (cost < bestCost) {
        best = p;
        bestCost = cost;
      }
    }
  }
  return best;
}

// 왼쪽 위 메뉴·칩 줄과 오른쪽 위 미니맵(집에서는 두 줄까지 되는 버튼)의 높이
const TOP_ROW_PX = 44;
const TOP_RIGHT = { w: 200, h: 100 };
// 눈 놀이 맵의 던지기·굴리기 줄. 행동 버튼 왼쪽(--snow-gap)부터
const SNOW_ROW_W = 160;
// 이름표 아래로 이만큼은 그 주민의 머리다
const HEAD_PX = 40;
// 조이스틱을 잡는 엄지 자리
const THUMB = { w: 180, h: 160 };

/** 버튼을 둘 수 있는 곳. 크기는 theme.css의 변수를 따른다 */
function readArea(width: number, height: number, snowy: boolean): { area: Box; blocks: Box[] } {
  const css = getComputedStyle(document.documentElement);
  const px = (name: string) => parseFloat(css.getPropertyValue(name)) || 0;
  const edge = px('--edge');
  const x0 = px('--safe-left') + edge;
  const x1 = width - px('--safe-right') - edge;
  const y1 = height - px('--safe-bottom') - edge;
  const top = px('--safe-top') + edge;
  return {
    area: { x0, y0: top + TOP_ROW_PX + GAP, x1, y1 },
    blocks: [
      { x0: x1 - TOP_RIGHT.w, y0: 0, x1: width, y1: top + TOP_RIGHT.h },
      { x0: x1 - px('--touch'), y0: 0, x1: width, y1: top + px('--view-top') + px('--touch') },
      { x0: x1 - px('--cluster-w'), y0: y1 - px('--cluster-h'), x1: width, y1: height },
      // 점프·앉기 버튼 줄
      {
        x0: x1 - px('--sit-right') - px('--jump'),
        y0: y1 - px('--jump-lift') - px('--jump'),
        x1: width,
        y1: height,
      },
      ...(snowy
        ? [
            {
              x0: x1 - px('--snow-gap') - SNOW_ROW_W,
              y0: y1 - px('--cluster-h'),
              x1: width,
              y1: height,
            },
          ]
        : []),
      { x0: 0, y0: y1 - THUMB.h, x1: x0 + THUMB.w, y1: height },
    ],
  };
}

const HIDDEN = 'translate3d(-200vw,0,0)';
const clip = new Vector4();

interface Placed {
  el: HTMLElement;
  size: Size;
  at: Point | null;
  transform: string;
}

export interface FloatLayer {
  /** 떠 있는 버튼 목록. 앞의 것이 자리를 먼저 잡는다 */
  set(floats: readonly FloatSpot[]): void;
  /** 매 프레임: 화면이 걸어 둔 요소를 물건 위로 옮긴다 */
  update(size: { width: number; height: number }): void;
}

export function createFloatLayer(
  camera: Camera,
  elementOf: (key: string) => HTMLElement | undefined,
  /** 비켜 갈 요소(펼친 채팅, 내 이름표). 매 프레임 읽는다 */
  avoidEls: () => readonly (HTMLElement | null)[],
  snowy = false,
): FloatLayer {
  const placed = new Map<string, Placed>();
  const viewProj = new Matrix4();
  let floats: readonly FloatSpot[] = [];
  let area: ReturnType<typeof readArea> | null = null;
  let areaFor = { width: 0, height: 0 };

  const write = (p: Placed, transform: string) => {
    if (p.transform === transform) return;
    p.transform = transform;
    p.el.style.transform = transform;
  };

  return {
    set(next) {
      const same = sameFloats(floats, next);
      floats = next;
      if (same) return;
      area = null;
      for (const key of placed.keys()) if (!next.some((f) => f.key === key)) placed.delete(key);
      // 글자가 바뀌면 폭이 달라진다
      for (const p of placed.values()) p.size = { w: 0, h: 0 };
    },
    update({ width, height }) {
      if (floats.length === 0) return;
      if (!area || areaFor.width !== width || areaFor.height !== height) {
        area = readArea(width, height, snowy);
        areaFor = { width, height };
      }
      camera.updateMatrixWorld();
      viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      const blocks = [...area.blocks];
      for (const avoid of avoidEls()) {
        const r = avoid?.getBoundingClientRect();
        if (!avoid || !r || r.width === 0) continue;
        const below = avoid.hasAttribute('data-name-tag') ? HEAD_PX : 0;
        blocks.push({ x0: r.left, y0: r.top, x1: r.right, y1: r.bottom + below });
      }
      for (const { key, kind, x, y, z } of floats) {
        const el = elementOf(key);
        if (!el) continue;
        let p = placed.get(key);
        // 화면이 숨었다 돌아오면 같은 key에 새 요소가 걸린다
        if (p?.el !== el) {
          p = { el, size: { w: 0, h: 0 }, at: null, transform: '' };
          placed.set(key, p);
        }
        if (p.size.w === 0) p.size = { w: el.offsetWidth, h: el.offsetHeight };
        clip.set(x, y, z, 1).applyMatrix4(viewProj);
        // 멀리서도 뜨는 씅질이 버튼은 씅질이가 화면 밖이면 가장자리에 붙들지 않는다
        const outside = Math.max(Math.abs(clip.x), Math.abs(clip.y)) > clip.w;
        if (clip.w <= 1e-6 || (kind === 'cat' && outside)) {
          p.at = null;
          write(p, HIDDEN);
          continue;
        }
        const { w, h } = p.size;
        const want = {
          x: ((clip.x / clip.w + 1) / 2) * width - w / 2,
          y: ((1 - clip.y / clip.w) / 2) * height - h,
        };
        const at = placeFloat(want, p.size, area.area, blocks, p.at);
        p.at = at;
        blocks.push({ x0: at.x, y0: at.y, x1: at.x + w, y1: at.y + h });
        write(p, `translate3d(${Math.round(at.x)}px,${Math.round(at.y)}px,0)`);
      }
    },
  };
}
