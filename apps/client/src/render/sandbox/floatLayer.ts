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

// 버튼과 비켜 갈 HUD 사이
const HUD_GAP = 8;
// 버튼끼리. 보이는 크기보다 넓은 누르는 영역(44px)이 서로 겹치지 않는 만큼
const FLOAT_GAP = 14;

const grow = ({ x0, y0, x1, y1 }: Box, by: number): Box => ({
  x0: x0 - by,
  y0: y0 - by,
  x1: x1 + by,
  y1: y1 + by,
});

// 비켜 있는 동안 블록을 양옆으로 이만큼 넓게 본다. 경계에서 제자리와 비킨 자리를 오가지 않게 한다
const STAY_GAP = 24;

const boxAt = ({ x, y }: Point, { w, h }: Size): Box => ({ x0: x, y0: y, x1: x + w, y1: y + h });
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const hits = (a: Box, b: Box) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
const isFree = (box: Box, area: Box, blocks: readonly Box[]) =>
  box.x0 >= area.x0 &&
  box.x1 <= area.x1 &&
  box.y0 >= area.y0 &&
  box.y1 <= area.y1 &&
  !blocks.some((b) => hits(box, b));

/** x 줄에서 y에 놓고, 막혔으면 바로 위나 아래. 그 줄에 빈 곳이 없으면 null */
function freeY(
  x: number,
  y: number,
  { w, h }: Size,
  area: Box,
  blocks: readonly Box[],
  margin: number,
  prevY: number | null,
): number | null {
  const column = blocks.filter((b) => x - margin < b.x1 && x + w + margin > b.x0);
  const free = (at: number) =>
    at >= area.y0 && at + h <= area.y1 && !column.some((b) => at < b.y1 && at + h > b.y0);
  if (free(y)) return y;
  const above = Math.max(...column.map((b) => b.y0 - h).filter((at) => at <= y && free(at)));
  const below = Math.min(...column.map((b) => b.y1).filter((at) => at >= y && free(at)));
  if (above === -Infinity) return below === Infinity ? null : below;
  if (below === Infinity || prevY === null) return above;
  return Math.abs(above - prevY) <= Math.abs(below - prevY) ? above : below;
}

/** 지난 프레임의 자리. moved = 막혀서 비켜 있었는지 */
export interface FloatPlace extends Point {
  moved: boolean;
}

/**
 * 가고 싶은 자리를 area 안으로 가둔다. blocks(HUD, 앞선 버튼)와 겹치면 바로 위로, 위에 자리가 없으면
 * 바로 아래로 비킨다. 이미 떠 있던 버튼은 둘 중 지난 자리에서 가까운 쪽을 지킨다.
 * 옆으로는 밀지 않되, 그 줄이 위아래로 꽉 찼으면 거기를 화면 끝으로 보고 빈 줄까지만 가둔다
 */
export function placeFloat(
  want: Point,
  size: Size,
  area: Box,
  blocks: readonly Box[],
  prev: FloatPlace | null,
): FloatPlace {
  const { w, h } = size;
  const x = clamp(want.x, area.x0, area.x1 - w);
  const y = clamp(want.y, area.y0, area.y1 - h);
  const prevY = prev?.y ?? null;
  const at =
    (prev?.moved ? freeY(x, y, size, area, blocks, STAY_GAP, prevY) : null) ??
    freeY(x, y, size, area, blocks, 0, prevY);
  if (at !== null) return { x, y: at, moved: at !== y };
  const columns = blocks
    .flatMap((b) => [b.x0 - w, b.x1])
    .filter((c) => c >= area.x0 && c + w <= area.x1)
    .sort((a, b) => Math.abs(a - x) - Math.abs(b - x));
  for (const c of columns) {
    const cy = freeY(c, y, size, area, blocks, 0, prevY);
    if (cy !== null) return { x: c, y: cy, moved: true };
  }
  return { x, y, moved: false };
}

// 버튼과 까닭 글자 사이
const TIP_GAP = 6;
const TIP_SIDES = ['above', 'below', 'left', 'right'] as const;
export type TipSide = (typeof TIP_SIDES)[number];

/** 까닭 글자 자리. 버튼은 그대로 두고 위·아래·왼쪽·오른쪽 중 빈 곳에 놓는다. 지난 쪽이 비어 있으면 지킨다 */
export function placeTip(
  button: Box,
  { w, h }: Size,
  area: Box,
  blocks: readonly Box[],
  prev: TipSide | null,
): Point & { side: TipSide } {
  const x = clamp((button.x0 + button.x1 - w) / 2, area.x0, area.x1 - w);
  const y = clamp((button.y0 + button.y1 - h) / 2, area.y0, area.y1 - h);
  const spots: Record<TipSide, Point> = {
    above: { x, y: button.y0 - TIP_GAP - h },
    below: { x, y: button.y1 + TIP_GAP },
    left: { x: button.x0 - TIP_GAP - w, y },
    right: { x: button.x1 + TIP_GAP, y },
  };
  const free = (side: TipSide) => isFree(boxAt(spots[side], { w, h }), area, blocks);
  const side =
    prev && free(prev)
      ? prev
      : (TIP_SIDES.find(free) ?? (spots.above.y >= area.y0 ? 'above' : 'below'));
  return { ...spots[side], side };
}

/** 화면에서 잰 HUD. 구성이나 크기가 바뀌었을 때만 새 객체가 온다 */
export interface HudLayout {
  /** safe-area 안쪽 전체 */
  root: Box;
  /** 펼친 채팅 */
  chat: Box | null;
  /** 비켜 갈 버튼·칩·배너 */
  blocks: readonly Box[];
}

// 메뉴·칩 줄과 그 아래 배너 줄(CatHud의 SECOND_ROW)의 높이. 배너가 뜰 때 버튼이 밀려나지 않게 늘 비워 둔다
const TOP_ROWS_PX = 98;
// 아래 가운데 안내 토스트(두 줄)의 높이. 같은 까닭으로 늘 비워 둔다
const TOAST_ROW_PX = 64;

/** 버튼을 둘 수 있는 곳과 비켜 갈 곳 */
function readArea({ root, chat, blocks }: HudLayout): { area: Box; blocks: Box[] } {
  const css = getComputedStyle(document.documentElement);
  const px = (name: string) => parseFloat(css.getPropertyValue(name)) || 0;
  const edge = px('--edge');
  // 부채꼴은 버튼이 자주 들고 나므로 빈 자리까지 통째로 비워 둔다
  const fan = px('--fan-extent');
  return {
    area: {
      x0: Math.max(root.x0 + edge, chat ? chat.x1 + HUD_GAP : 0),
      y0: root.y0 + edge + TOP_ROWS_PX + HUD_GAP,
      x1: root.x1 - edge,
      y1: root.y1 - edge - TOAST_ROW_PX - HUD_GAP,
    },
    blocks: [...blocks, { ...root, x0: root.x1 - fan, y0: root.y1 - fan }].map((b) =>
      grow(b, HUD_GAP),
    ),
  };
}

const clip = new Vector4();
// 카메라 바로 뒤에서 버튼이 좌우 끝을 오가지 않게, 이만큼(화면 반폭의 비율) 넘어가야 반대쪽으로 옮긴다
const SIDE_KEEP = 0.2;

interface Placed {
  el: HTMLElement;
  /** 카메라 뒤에 있을 때 붙는 쪽. 1 = 오른쪽 */
  side: number;
  at: FloatPlace | null;
  tip: TipSide | null;
}

function moveTo(el: HTMLElement, x: number, y: number): void {
  const transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0px)`;
  if (el.style.transform !== transform) el.style.transform = transform;
}

export interface FloatLayer {
  /** 떠 있는 버튼 목록. 앞의 것이 자리를 먼저 잡는다 */
  set(floats: readonly FloatSpot[]): void;
  /** 매 프레임: 화면이 걸어 둔 요소를 물건 위로 옮긴다. 화면 밖이나 카메라 뒤면 가까운 가장자리에 남긴다 */
  update(size: { width: number; height: number }): void;
}

export function createFloatLayer(
  camera: Camera,
  elementOf: (key: string) => HTMLElement | undefined,
  /** 화면에서 잰 HUD. 매 프레임 묻지만 바뀌지 않았으면 같은 객체가 온다 */
  hudLayout: () => HudLayout | null,
): FloatLayer {
  const placed = new Map<string, Placed>();
  const viewProj = new Matrix4();
  let floats: readonly FloatSpot[] = [];
  let layout: HudLayout | null = null;
  let hud: ReturnType<typeof readArea> | null = null;

  return {
    set(next) {
      const same = sameFloats(floats, next);
      floats = next;
      if (same) return;
      for (const key of placed.keys()) if (!next.some((f) => f.key === key)) placed.delete(key);
    },
    update({ width, height }) {
      if (floats.length === 0) return;
      const measured = hudLayout();
      if (measured && measured !== layout) hud = readArea(measured);
      layout = measured;
      if (!hud) return;
      camera.updateMatrixWorld();
      viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      const blocks = [...hud.blocks];
      const { area } = hud;
      for (const { key, x, y, z } of floats) {
        const el = elementOf(key);
        if (!el) continue;
        let p = placed.get(key);
        // 화면이 숨었다 돌아오면 같은 key에 새 요소가 걸린다
        if (p?.el !== el) {
          p = { el, side: 0, at: null, tip: null };
          placed.set(key, p);
        }
        // 글자가 바뀌면 크기도 달라져 매번 잰다
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        clip.set(x, y, z, 1).applyMatrix4(viewProj);
        const depth = Math.max(Math.abs(clip.w), 1e-6);
        const nx = clip.x / depth;
        if (clip.w > 0) p.side = 0;
        else if (p.side === 0 || nx * p.side < -SIDE_KEEP) p.side = nx < 0 ? -1 : 1;
        const want = {
          x: p.side === 0 ? ((nx + 1) / 2) * width - w / 2 : p.side * width,
          y: ((1 - clip.y / depth) / 2) * height - h,
        };
        p.at = placeFloat(want, { w, h }, area, blocks, p.at);
        blocks.push(grow(boxAt(p.at, { w, h }), FLOAT_GAP));
        moveTo(el, p.at.x, p.at.y);
      }
      // 까닭은 버튼이 모두 자리 잡은 뒤에 놓는다. 까닭이 붙고 떨어져도 버튼은 움직이지 않는다
      let own = hud.blocks.length;
      for (const { key } of floats) {
        const p = placed.get(key);
        if (!p?.at || elementOf(key) !== p.el) continue;
        const tip = p.el.querySelector<HTMLElement>('[data-float-tip]');
        const button = boxAt(p.at, { w: p.el.offsetWidth, h: p.el.offsetHeight });
        const self = own++;
        if (!tip) {
          p.tip = null;
          continue;
        }
        const size = { w: tip.offsetWidth, h: tip.offsetHeight };
        const others = blocks.filter((_, i) => i !== self);
        const at = placeTip(button, size, area, others, p.tip);
        p.tip = at.side;
        blocks.push(boxAt(at, size));
        moveTo(tip, at.x - p.at.x, at.y - p.at.y);
      }
    },
  };
}
