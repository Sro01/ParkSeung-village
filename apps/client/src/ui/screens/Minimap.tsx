import type { MapDef, MapId, MinigameId, PortalMap, SurfaceKind, Vec2 } from '@psv/shared';
import { useCallback, useEffect, useImperativeHandle, useRef, type Ref } from 'react';
import { hudBlockRef, useSandboxHud } from '@/store/hud';
import { cn } from '@/ui/cn';

/** 씅질이는 이 거리(m) 안에 있을 때만 미니맵에 나온다(씅질이 찾기와 겹치지 않게) */
export const CAT_MINIMAP_RADIUS = 15;

const SMALL = { w: 144, h: 96 };
// 펼쳐도 화면 가운데(씅질이·내 캐릭터)를 덮지 않게 오른쪽 위 구석에 머무는 크기
const LARGE = { w: 300, h: 190 };

const SURFACE_COLORS: Record<SurfaceKind, string> = {
  grass: '#5f9a63',
  road: '#6b7186',
  sidewalk: '#a9a597',
  plaza: '#c4b995',
  paving: '#9b9585',
  sand: '#cbb883',
  dirt: '#957f5d',
  slope: '#7a9c6c',
  parking: '#575e76',
  // 눈 놀이 맵은 밤이라 지도가 화면에서 가장 밝지 않게 남색으로 깔고, 길만 따뜻한 색으로 가른다
  snow: '#2c3b5e',
  snowPath: '#7d6d58',
  ice: '#3f7396',
  wood: '#b99a6c',
  rug: '#c08d7e',
};
const BASE_COLOR = '#5f9a63';
const BLOCKED_COLOR = 'rgba(18, 22, 36, 0.55)';
// 소품이 빽빽한 눈밭에서 막힌 칸이 길과 표시를 덮지 않게 옅게 칠한다
const SNOW_BLOCKED_COLOR = 'rgba(12, 18, 38, 0.5)';
const TREE_COLOR = '#35b377';
const FIRE_COLOR = '#ff8a2b';
const OUTLINE = 'rgba(18, 22, 36, 0.9)';
const ENTRANCE_COLOR = '#ffc93c';
const PORTAL_COLOR = '#b9a4ff';
const EVENT_PORTAL_COLOR = '#ff4b55';
const CLONE_COLOR = '#3fdcff';
const STATUE_COLOR = '#ff8fb1';
const ME_COLOR = '#5aa9ff';
const CAT_RING = '#6bd96b';

export interface MinimapTransform {
  /** 미터 → CSS px */
  scale: number;
  width: number;
  height: number;
}

/** 맵 비율을 지켜 상자(boxW×boxH px) 안에 들어가는 크기 */
export function fitMinimap(map: MapDef, boxW: number, boxH: number): MinimapTransform {
  const mapW = map.widthCells * map.cellSize;
  const mapH = map.depthCells * map.cellSize;
  const scale = Math.min(boxW / mapW, boxH / mapH);
  return { scale, width: mapW * scale, height: mapH * scale };
}

/** 맵 좌표(m) → 미니맵 좌표(px). x는 오른쪽, z(남쪽)는 아래 */
export function toMinimap(t: MinimapTransform, p: Vec2): { x: number; y: number } {
  return { x: p.x * t.scale, y: p.z * t.scale };
}

export function isCatOnMinimap(me: Vec2 | null, cat: Vec2 | null): boolean {
  if (!me || !cat) return false;
  return Math.hypot(cat.x - me.x, cat.z - me.z) <= CAT_MINIMAP_RADIUS;
}

export type MinimapMarker =
  | { kind: 'entrance'; at: Vec2; minigame: MinigameId }
  | { kind: 'portal'; at: Vec2; to: PortalMap; event: boolean }
  | { kind: 'clone'; at: Vec2 }
  | { kind: 'statue'; at: Vec2 };

/** 늘 보이는 표시: 미니게임 입구, 씅질이 석상, 그리고 열린 출입구와 분신 씅질이 아치 */
export function minimapMarkers(
  map: MapDef,
  open: readonly PortalMap[],
  cloneGate: Vec2 | null,
): MinimapMarker[] {
  const markers: MinimapMarker[] = map.minigameEntrances.map((e) => ({
    kind: 'entrance',
    at: e.at,
    minigame: e.minigame,
  }));
  if (cloneGate) markers.push({ kind: 'clone', at: cloneGate });
  if (map.statue) markers.push({ kind: 'statue', at: map.statue });
  for (const { at, to, event = false } of map.portals)
    if (open.includes(to)) markers.push({ kind: 'portal', at, to, event });
  return markers;
}

/** 조립 쪽이 초당 5~10번 넘기는 점 위치 */
export interface MinimapFrame {
  me: { x: number; z: number; ry: number } | null;
  others: readonly Vec2[];
  cat: Vec2 | null;
}

export interface MinimapHandle {
  /** React를 거치지 않고 캔버스에 바로 그린다 */
  draw(frame: MinimapFrame): void;
}

export interface MinimapProps {
  map: MapDef;
  /** 열린 출입구(포털)가 가는 맵. 바뀔 때만 새 배열을 준다 */
  portals: readonly PortalMap[];
  /** 분신 씅질이 아치 자리. 없으면 null */
  cloneGate: Vec2 | null;
  className?: string;
  ref?: Ref<MinimapHandle>;
}

// 맵 배경(지면 칠하기 + 막힌 칸)은 칸 하나 = 1px로 한 번만 그려 두고 늘려 쓴다
const backgrounds = new Map<MapId, HTMLCanvasElement | null>();

function backgroundFor(map: MapDef): HTMLCanvasElement | null {
  if (backgrounds.has(map.id)) return backgrounds.get(map.id) ?? null;
  const canvas = document.createElement('canvas');
  canvas.width = map.widthCells;
  canvas.height = map.depthCells;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    backgrounds.set(map.id, null);
    return null;
  }
  const c = 1 / map.cellSize;
  ctx.fillStyle = BASE_COLOR;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const s of map.surfaces) {
    ctx.fillStyle = SURFACE_COLORS[s.kind];
    ctx.fillRect(s.min.x * c, s.min.z * c, (s.max.x - s.min.x) * c, (s.max.z - s.min.z) * c);
  }
  ctx.fillStyle = map.snow ? SNOW_BLOCKED_COLOR : BLOCKED_COLOR;
  map.blocked.forEach((row, cz) => {
    for (let cx = 0; cx < row.length; cx++) if (row[cx] === '#') ctx.fillRect(cx, cz, 1, 1);
  });
  backgrounds.set(map.id, canvas);
  return canvas;
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.stroke();
}

/**
 * 샌드박스 미니맵(오른쪽 위에 두는 것을 전제로 한 크기). 탭하면 커지고 다시 탭하면 작아진다.
 * 점 위치는 React 상태가 아니라 ref의 draw()로 넘긴다.
 */
export function Minimap({ map, portals, cloneGate, className, ref }: MinimapProps) {
  const expanded = useSandboxHud((s) => s.minimapExpanded);
  const setExpanded = useSandboxHud((s) => s.setMinimapExpanded);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<MinimapFrame>({ me: null, others: [], cat: null });
  const box = expanded ? LARGE : SMALL;
  const t = fitMinimap(map, box.w, box.h);

  const paint = useCallback(() => {
    const size = expanded ? LARGE : SMALL;
    const t = fitMinimap(map, size.w, size.h);
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(t.width * dpr);
    const h = Math.round(t.height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, t.width, t.height);
    const bg = backgroundFor(map);
    if (bg) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(bg, 0, 0, t.width, t.height);
    }
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.5;
    const unit = expanded ? 1.6 : 1;

    const tree = map.props.find((p) => p.kind === 'xmas_tree');
    if (tree) {
      const p = toMinimap(t, tree.at);
      const r = 6 * unit;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - r);
      ctx.lineTo(p.x + r * 0.8, p.y + r * 0.7);
      ctx.lineTo(p.x - r * 0.8, p.y + r * 0.7);
      ctx.closePath();
      ctx.fillStyle = TREE_COLOR;
      ctx.fill();
      ctx.stroke();
    }
    if (map.treats) {
      const p = toMinimap(t, map.treats.fire);
      dot(ctx, p.x, p.y, 3 * unit, FIRE_COLOR);
    }

    for (const m of minimapMarkers(map, portals, cloneGate)) {
      const p = toMinimap(t, m.at);
      if (m.kind === 'statue') {
        // 입구·포털의 네모와 구별되게 마름모
        const r = 4 * unit;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - r);
        ctx.lineTo(p.x + r, p.y);
        ctx.lineTo(p.x, p.y + r);
        ctx.lineTo(p.x - r, p.y);
        ctx.closePath();
        ctx.fillStyle = STATUE_COLOR;
        ctx.fill();
        ctx.stroke();
        continue;
      }
      // 입구끼리 가까이 모인 맵에서도 작은 지도에서 맞닿지 않게 입구 표시는 포털보다 작게 그린다
      const s = (m.kind === 'portal' ? 4 : 3) * unit;
      ctx.fillStyle =
        m.kind === 'entrance'
          ? ENTRANCE_COLOR
          : m.kind === 'clone'
            ? CLONE_COLOR
            : m.event
              ? EVENT_PORTAL_COLOR
              : PORTAL_COLOR;
      ctx.fillRect(p.x - s, p.y - s, s * 2, s * 2);
      ctx.strokeRect(p.x - s, p.y - s, s * 2, s * 2);
    }

    const { me, others, cat } = frameRef.current;
    for (const o of others) {
      const p = toMinimap(t, o);
      dot(ctx, p.x, p.y, 2.5 * unit, '#ffffff');
    }
    if (cat && isCatOnMinimap(me, cat)) {
      const p = toMinimap(t, cat);
      ctx.save();
      ctx.strokeStyle = CAT_RING;
      ctx.lineWidth = 2;
      dot(ctx, p.x, p.y, 3.5 * unit, OUTLINE);
      ctx.restore();
    }
    if (me) {
      const p = toMinimap(t, me);
      // ry = 0이면 남쪽(+z, 화면 아래)을 본다
      const fx = Math.sin(me.ry);
      const fy = Math.cos(me.ry);
      const len = 6 * unit;
      const half = 3.5 * unit;
      ctx.beginPath();
      ctx.moveTo(p.x + fx * len, p.y + fy * len);
      ctx.lineTo(p.x - fx * half + fy * half, p.y - fy * half - fx * half);
      ctx.lineTo(p.x - fx * half - fy * half, p.y - fy * half + fx * half);
      ctx.closePath();
      ctx.fillStyle = ME_COLOR;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }
  }, [map, portals, cloneGate, expanded]);

  useImperativeHandle(
    ref,
    () => ({
      draw(frame) {
        frameRef.current = frame;
        paint();
      },
    }),
    [paint],
  );

  useEffect(paint, [paint]);

  return (
    <button
      ref={hudBlockRef}
      type="button"
      data-ui
      aria-label={expanded ? '미니맵 작게 보기' : '미니맵 크게 보기'}
      aria-pressed={expanded}
      onClick={() => setExpanded(!expanded)}
      className={cn(
        'pointer-events-auto focus-ring block cursor-pointer overflow-hidden rounded-ui border border-line bg-glass p-0 outline-none',
        className,
      )}
    >
      <canvas
        ref={canvasRef}
        aria-hidden
        className="block"
        style={{ width: `${t.width}px`, height: `${t.height}px` }}
      />
    </button>
  );
}
