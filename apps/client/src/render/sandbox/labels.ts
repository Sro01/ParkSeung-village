import { Matrix4, Vector3, Vector4, type Camera } from 'three';
import { AFFINITY_LEVELS } from '@psv/shared';
import { UI_ATTR } from '@/input/actions';
import type { LabelLie } from './seating';

export type BubbleKind = 'emote' | 'phrase' | 'chat';

export interface LabelInfo {
  nickname: string;
  /** 친밀도 단계 1~7 */
  level: number;
  /** 이름표 아래 작은 표시(예: 쫓기는 중). 없으면 숨김 */
  badge?: string | null;
}

export interface LabelLayer {
  upsert(id: string, info: LabelInfo): void;
  remove(id: string): void;
  /** 머리 위 말풍선(이모티콘·문구·채팅). 글자는 textContent로만 넣는다 */
  say(id: string, text: string, kind: BubbleKind, nowMs?: number): void;
  /**
   * 매 프레임: positionOf(id, out)가 머리 위 월드 좌표를 out에 넣고 true를 돌려주면 그 자리에 표시, false면 숨김.
   * 누운 주민이면 lie를 채워 이름표가 몸을 덮지 않고 머리 바깥쪽으로 붙게 한다.
   * React 없이 DOM transform만 바꾼다(바뀐 것만)
   */
  update(
    positionOf: (id: string, out: Vector3, lie: LabelLie) => boolean,
    nowMs?: number,
    size?: { width: number; height: number },
    /** 내 id: 머리가 화면 위로 벗어나도 이름표·말풍선을 화면 위쪽에 붙여 계속 보여 준다 */
    selfId?: string | null,
  ): void;
  /** 층 전체 표시 여부(다른 화면이 위에 떠 update가 멈춘 동안 숨긴다) */
  setVisible(visible: boolean): void;
  /** 이름표를 탭했을 때(차단 메뉴 등). 반환값은 해제 */
  onTapName(cb: (id: string) => void): () => void;
  dispose(): void;
}

const NEAR_DIST = 12;
const FAR_DIST = 30;
const FAR_SCALE = 0.6;
const SCREEN_MARGIN = 1.15;
// 카메라에서 이 거리(m) 안의 이름표는 머리가 화면 위로 잘려도 위쪽 끝에 붙여 둔다(가까이 확대했을 때)
const PIN_DIST = 4;
const PIN_TOP_PX = 8;
const BUBBLE_MS: Readonly<Record<BubbleKind, number>> = { emote: 3000, phrase: 4000, chat: 5000 };

const clip = new Vector4();

/**
 * 월드 좌표 → 화면 px(왼쪽 위 원점). 카메라 뒤이거나 화면에서 멀리 벗어나면 false.
 * out.distance는 카메라까지 거리(m).
 */
export function projectToScreen(
  world: Vector3,
  viewProj: Matrix4,
  cameraPos: Vector3,
  width: number,
  height: number,
  out: { x: number; y: number; distance: number },
): boolean {
  clip.set(world.x, world.y, world.z, 1).applyMatrix4(viewProj);
  if (clip.w <= 1e-6) return false;
  const nx = clip.x / clip.w;
  const ny = clip.y / clip.w;
  if (Math.abs(nx) > SCREEN_MARGIN || Math.abs(ny) > SCREEN_MARGIN) return false;
  out.x = ((nx + 1) / 2) * width;
  out.y = ((1 - ny) / 2) * height;
  out.distance = world.distanceTo(cameraPos);
  return true;
}

/**
 * projectToScreen이 숨긴 점이 화면 위쪽으로 벗어난 것이면 위쪽 끝 좌표를 out에 넣고 true.
 * self면 카메라 뒤로 넘어가도(바짝 당겨 내려다볼 때) 가운데 위에 붙인다.
 */
function pinAbove(
  world: Vector3,
  viewProj: Matrix4,
  cameraPos: Vector3,
  width: number,
  self: boolean,
  out: { x: number; y: number; distance: number },
): boolean {
  clip.set(world.x, world.y, world.z, 1).applyMatrix4(viewProj);
  const front = clip.w > 1e-6;
  const nx = front ? clip.x / clip.w : 0;
  if (!self && (!front || clip.y <= 0 || Math.abs(nx) > 1)) return false;
  out.x = ((Math.max(-1, Math.min(1, nx)) + 1) / 2) * width;
  out.y = 0;
  out.distance = world.distanceTo(cameraPos);
  return true;
}

/** 거리별 이름표 크기. 30m 밖은 0(숨김) */
export function labelScale(distance: number): number {
  if (distance > FAR_DIST) return 0;
  if (distance <= NEAR_DIST) return 1;
  return 1 - ((distance - NEAR_DIST) / (FAR_DIST - NEAR_DIST)) * (1 - FAR_SCALE);
}

/** 친밀도 단계 이름. top = 7단계(집사) 전용 모양 */
export function titleFor(level: number): { name: string; top: boolean } {
  const max = AFFINITY_LEVELS.at(-1);
  const def =
    AFFINITY_LEVELS.find((l) => l.level === level) ?? (level > 1 ? max : AFFINITY_LEVELS[0]);
  return { name: def?.name ?? '', top: def !== undefined && def === max };
}

interface Label {
  el: HTMLDivElement;
  name: HTMLSpanElement;
  title: HTMLSpanElement;
  badge: HTMLSpanElement;
  tag: HTMLDivElement;
  bubble: HTMLDivElement;
  bubbleUntil: number;
  shown: boolean;
  bubbleShown: boolean;
  /** 지금 transform에 쓴 값 */
  at: { x: number; y: number; ax: number; ay: number; zoom: number; pinned: boolean };
  z: number;
}

// 3D 위 글자: 색·글꼴은 theme.css 변수, 글자 크기(12/14px)·그림자 한 겹은 글자 단계·text-shadow-scene과 같은 값
const TAG_STYLE =
  'display:flex;flex-direction:column;align-items:center;gap:0;padding:2px 8px;border-radius:10px;' +
  'background:var(--color-glass);border:1px solid var(--color-line);color:var(--color-fg);' +
  'pointer-events:auto;cursor:pointer;white-space:nowrap;font-weight:600;line-height:16px;' +
  'text-shadow:0 1px 2px rgb(0 0 0 / 0.6);';
const TOP_TAG_STYLE =
  'background:var(--color-accent);border-color:var(--color-accent-deep);color:var(--color-on-accent);text-shadow:none;';
const BADGE_STYLE =
  'margin-top:2px;padding:0 6px;border-radius:6px;background:var(--color-danger);color:#2b0606;font-size:12px;line-height:16px;text-shadow:none;';
const BUBBLE_STYLE =
  'margin-bottom:4px;max-width:180px;padding:4px 10px;border-radius:10px;background:var(--color-fg);color:var(--color-panel);' +
  'font-weight:600;font-size:14px;line-height:20px;text-align:center;word-break:keep-all;overflow-wrap:anywhere;' +
  'box-shadow:0 1px 3px rgb(0 0 0 / 0.3);';

export function createLabelLayer(container: HTMLElement, camera: Camera): LabelLayer {
  const layer = document.createElement('div');
  layer.style.cssText =
    'position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:var(--z-labels, 0);' +
    'font-family:var(--font-sans);';
  container.append(layer);

  const labels = new Map<string, Label>();
  const tapListeners = new Set<(id: string) => void>();
  const viewProj = new Matrix4();
  const camPos = new Vector3();
  const world = new Vector3();
  const screen = { x: 0, y: 0, distance: 0 };
  const lie = { amount: 0, from: new Vector3() };
  const chest = { x: 0, y: 0, distance: 0 };

  const onClick = (e: Event) => {
    const tag = (e.target as Element | null)?.closest?.('[data-label-id]');
    const id = tag?.getAttribute('data-label-id');
    if (id) for (const cb of tapListeners) cb(id);
  };
  layer.addEventListener('click', onClick);

  const make = (id: string): Label => {
    const el = document.createElement('div');
    el.setAttribute('data-label', '');
    el.style.cssText =
      'position:absolute;left:0;top:0;display:none;flex-direction:column;align-items:center;' +
      'transform-origin:50% 100%;will-change:transform;';
    const bubble = document.createElement('div');
    bubble.setAttribute('data-bubble', '');
    bubble.style.cssText = BUBBLE_STYLE + 'display:none;';
    const tag = document.createElement('div');
    tag.setAttribute(UI_ATTR, '');
    tag.setAttribute('data-label-id', id);
    tag.style.cssText = TAG_STYLE;
    const name = document.createElement('span');
    name.style.fontSize = '12px';
    const title = document.createElement('span');
    title.style.cssText = 'font-size:12px;font-weight:500;opacity:0.75;';
    const badge = document.createElement('span');
    badge.setAttribute('data-badge', '');
    badge.style.cssText = BADGE_STYLE + 'display:none;';
    tag.append(name, title, badge);
    el.append(bubble, tag);
    layer.append(el);
    return {
      el,
      name,
      title,
      badge,
      tag,
      bubble,
      bubbleUntil: 0,
      shown: false,
      bubbleShown: false,
      at: { x: NaN, y: 0, ax: 0, ay: 0, zoom: 0, pinned: false },
      z: -1,
    };
  };

  return {
    upsert(id, info) {
      let l = labels.get(id);
      if (!l) {
        l = make(id);
        labels.set(id, l);
      }
      const t = titleFor(info.level);
      if (l.name.textContent !== info.nickname) l.name.textContent = info.nickname;
      if (l.title.textContent !== t.name) {
        l.title.textContent = t.name;
        l.tag.style.cssText = TAG_STYLE + (t.top ? TOP_TAG_STYLE : '');
      }
      const badge = info.badge ?? '';
      if (l.badge.textContent !== badge) {
        l.badge.textContent = badge;
        l.badge.style.display = badge ? 'block' : 'none';
      }
    },
    remove(id) {
      labels.get(id)?.el.remove();
      labels.delete(id);
    },
    say(id, text, kind, nowMs = performance.now()) {
      const l = labels.get(id);
      if (!l) return;
      l.bubble.textContent = text;
      l.bubble.style.fontSize = kind === 'emote' ? '28px' : '14px';
      l.bubble.style.background = kind === 'emote' ? 'transparent' : '#fff';
      l.bubble.style.boxShadow = kind === 'emote' ? 'none' : '0 1px 3px rgb(0 0 0 / 0.3)';
      l.bubbleUntil = nowMs + BUBBLE_MS[kind];
    },
    update(positionOf, nowMs = performance.now(), size, selfId) {
      const width = size?.width ?? container.clientWidth;
      const height = size?.height ?? container.clientHeight;
      camera.updateMatrixWorld();
      viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      camera.getWorldPosition(camPos);
      for (const [id, l] of labels) {
        const self = id === selfId;
        lie.amount = 0;
        let visible = positionOf(id, world, lie);
        const pinned = visible && (self || world.distanceTo(camPos) <= PIN_DIST);
        visible &&=
          projectToScreen(world, viewProj, camPos, width, height, screen) ||
          (pinned && pinAbove(world, viewProj, camPos, width, self, screen));
        const scale = visible ? labelScale(screen.distance) : 0;
        visible &&= scale > 0;
        if (visible !== l.shown) {
          l.el.style.display = visible ? 'flex' : 'none';
          l.shown = visible;
        }
        const bubbleOn = visible && nowMs < l.bubbleUntil;
        if (bubbleOn !== l.bubbleShown) {
          l.bubble.style.display = bubbleOn ? 'block' : 'none';
          l.bubbleShown = bubbleOn;
        }
        if (!visible) continue;
        // 이름표에서 앵커에 닿는 점(%). 서 있으면 아래 가운데, 누우면 머리 쪽의 반대편 가장자리
        let ax = -50;
        let ay = -100;
        if (lie.amount > 0 && projectToScreen(lie.from, viewProj, camPos, width, height, chest)) {
          const dx = screen.x - chest.x;
          const dy = screen.y - chest.y;
          const len = Math.hypot(dx, dy);
          if (len > 1) {
            ax += (dx / len) * 50 * lie.amount;
            ay += (1 + dy / len) * 50 * lie.amount;
          }
        }
        const x = Math.round(screen.x);
        const y = Math.round(screen.y);
        ax = Math.round(ax);
        ay = Math.round(ay);
        const zoom = Math.round(scale * 100) / 100;
        const at = l.at;
        if (
          x !== at.x ||
          y !== at.y ||
          ax !== at.ax ||
          ay !== at.ay ||
          zoom !== at.zoom ||
          pinned !== at.pinned
        ) {
          at.x = x;
          at.y = y;
          at.ax = ax;
          at.ay = ay;
          at.zoom = zoom;
          at.pinned = pinned;
          const top = pinned ? `max(${PIN_TOP_PX}px, ${y}px + ${ay}%)` : `calc(${y}px + ${ay}%)`;
          l.el.style.transform = `translate3d(${x}px,0,0) translate(${ax}%,${top}) scale(${zoom.toFixed(2)})`;
        }
        // 가까운 이름표가 위에
        const z = Math.max(0, 1000 - Math.round(screen.distance * 10));
        if (z !== l.z) {
          l.el.style.zIndex = String(z);
          l.z = z;
        }
      }
    },
    setVisible(visible) {
      layer.style.display = visible ? '' : 'none';
    },
    onTapName(cb) {
      tapListeners.add(cb);
      return () => tapListeners.delete(cb);
    },
    dispose() {
      layer.removeEventListener('click', onClick);
      tapListeners.clear();
      labels.clear();
      layer.remove();
    },
  };
}
