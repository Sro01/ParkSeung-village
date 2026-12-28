import type { MapId } from '@psv/shared';
import { create } from 'zustand';
import type { Box, HudLayout } from '@/render/sandbox/floatLayer';
import type { RevealPhase } from '@/render/sandbox/revealCutscene';
import type { FloatAction } from './catFlow';

/**
 * 미니게임 HUD 표시값. 미니게임이 값이 바뀔 때만 setHud로 쓰고 MinigameHud가 selector로 읽는다.
 * 프레임마다 바뀌는 값(타이머·게이지·점수 숫자)은 여기가 아니라 아래 hudFrame으로 쓴다.
 */
export interface MinigameHudValues {
  /** 가운데 큰 카운트다운. 3·2·1, 0이면 "시작!", null이면 숨김 */
  countdown: number | null;
  /** 가운데 아래 한 줄(반응 단계, "끝!" 등) */
  caption: string | null;
  /** 게이지 이름. null이면 게이지를 숨긴다 */
  meterLabel: string | null;
  /** 보조 수치 칩 하나에 구분선으로 나눠 그릴 조각들. null이면 숨김 */
  stats: readonly string[] | null;
  /** 위 가운데 남은 시간 칸을 보일지 */
  showTimer: boolean;
  /** 오른쪽 위 점수 칸 뒤에 붙는 단위. null이면 점수 칸을 숨긴다 */
  scoreUnit: string | null;
  /** 오른쪽 아래 큰 행동 버튼 글자. null이면 숨김. 누르면 input.trigger('act')와 같다 */
  actionLabel: string | null;
}

const EMPTY: MinigameHudValues = {
  countdown: null,
  caption: null,
  meterLabel: null,
  stats: null,
  showTimer: false,
  scoreUnit: null,
  actionLabel: null,
};

export const useMinigameHud = create<MinigameHudValues>()(() => ({ ...EMPTY }));

const sameValue = (a: unknown, b: unknown) =>
  a === b ||
  (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]));

/** 바뀐 칸만 반영한다. 같은 값을 다시 써도 리렌더가 일어나지 않는다 */
export function setHud(patch: Partial<MinigameHudValues>): void {
  const current = useMinigameHud.getState();
  const changed = (Object.keys(patch) as (keyof MinigameHudValues)[]).some(
    (k) => patch[k] !== undefined && !sameValue(patch[k], current[k]),
  );
  if (changed) useMinigameHud.setState(patch);
}

export function resetHud(): void {
  useMinigameHud.setState({ ...EMPTY });
  lastWritten = {};
  actionHandler = null;
}

// ---- 프레임 통로: HUD가 요소를 걸어 두면 미니게임이 React를 거치지 않고 DOM에 직접 쓴다 ----

export interface HudFrameSlots {
  /** 남은 시간 글자 */
  timer?: HTMLElement | null;
  /** 게이지 채움 요소(가로 scaleX 0~1) */
  meter?: HTMLElement | null;
  /** 점수 숫자 */
  score?: HTMLElement | null;
}

let slots: HudFrameSlots = {};
let lastWritten: { timer?: string; meter?: number; score?: string } = {};

/** MinigameHud가 마운트 때 부른다. 반환값은 해제 */
export function bindHudFrame(next: HudFrameSlots): () => void {
  slots = next;
  lastWritten = {};
  return () => {
    if (slots === next) slots = {};
  };
}

/** 미니게임이 프레임마다 불러도 된다. 값이 같으면 DOM을 건드리지 않는다 */
export const hudFrame = {
  timer(text: string): void {
    if (lastWritten.timer === text || !slots.timer) return;
    lastWritten.timer = text;
    slots.timer.textContent = text;
  },
  meter(ratio: number): void {
    const r = Math.round(Math.min(1, Math.max(0, ratio)) * 1000) / 1000;
    if (lastWritten.meter === r || !slots.meter) return;
    lastWritten.meter = r;
    slots.meter.style.transform = `scaleX(${r})`;
  },
  score(text: string): void {
    if (lastWritten.score === text || !slots.score) return;
    lastWritten.score = text;
    slots.score.textContent = text;
  },
};

// ---- 행동 버튼: HUD 버튼 → 실행기가 걸어 둔 처리기(보통 input.trigger('act')) ----

let actionHandler: (() => void) | null = null;

export function setHudActionHandler(fn: (() => void) | null): void {
  actionHandler = fn;
}

export function pressHudAction(): void {
  actionHandler?.();
}

// ---- 샌드박스 HUD: 채팅 패널·메뉴 서랍·미니맵의 펼침 상태(방 데이터는 `@/store/room`) ----

export type { FloatAction } from './catFlow';

export interface SandboxHudState {
  chatOpen: boolean;
  /** 보조 기능(옷장·도감·랭킹·설정·나가기)을 접어 둔 오른쪽 서랍 */
  menuOpen: boolean;
  /** 친구 마을 발전도 패널 */
  villageOpen: boolean;
  minimapExpanded: boolean;
  /** 3D 씬 준비 상태(방 입장과 함께 만들고 방을 나가면 해제) */
  scene: 'idle' | 'loading' | 'ready' | 'error';
  /** 물건·장소 위에 떠 있는 버튼(앞의 것이 먼저). 바뀔 때만 쓴다(화면 위치는 registerFloatEl, 씅질이 버튼은 `@/store/cat`의 catAction) */
  floats: readonly FloatAction[];
  /** 반전 연출 중: 자막 단계·건너뛰기 가능 여부(단계가 바뀔 때만 쓴다). 그동안 HUD를 숨기고 조작을 잠근다 */
  reveal: { phase: RevealPhase; canSkip: boolean } | null;
  /** 포털로 다른 맵 방에 들어가는 중 */
  travel: MapId | null;
  setChatOpen(open: boolean): void;
  setMenuOpen(open: boolean): void;
  setVillageOpen(open: boolean): void;
  setMinimapExpanded(expanded: boolean): void;
}

export const useSandboxHud = create<SandboxHudState>()((set) => ({
  chatOpen: false,
  menuOpen: false,
  villageOpen: false,
  minimapExpanded: false,
  scene: 'idle',
  floats: [],
  reveal: null,
  travel: null,
  setChatOpen: (chatOpen) => set({ chatOpen }),
  setMenuOpen: (menuOpen) => set({ menuOpen }),
  setVillageOpen: (villageOpen) => set({ villageOpen }),
  setMinimapExpanded: (minimapExpanded) => set({ minimapExpanded }),
}));

/** 미니맵 한 장(씬이 초당 몇 번 넘긴다). `@/ui/screens/Minimap`의 MinimapFrame과 같은 모양 */
export interface SandboxMinimapFrame {
  me: { x: number; z: number; ry: number } | null;
  others: readonly { x: number; z: number }[];
  cat: { x: number; z: number } | null;
}

let minimap: { draw(frame: SandboxMinimapFrame): void } | null = null;

/** SandboxHud가 미니맵을 걸어 둔다. 반환값은 해제 */
export function bindSandboxMinimap(
  target: { draw(frame: SandboxMinimapFrame): void } | null,
): () => void {
  minimap = target;
  return () => {
    if (minimap === target) minimap = null;
  };
}

/** 씬이 React를 거치지 않고 미니맵에 바로 그린다 */
export function drawSandboxMinimap(frame: SandboxMinimapFrame): void {
  minimap?.draw(frame);
}

// ---- 떠 있는 버튼: 화면이 요소를 걸어 두면 씬이 매 프레임 위치를 직접 쓰고, 누름은 조립 쪽이 건 처리기로 간다 ----

const floatEls = new Map<string, HTMLElement>();
let floatHandler: ((float: FloatAction) => void) | null = null;

/** 버튼의 ref 콜백에서 부른다. key = FloatAction.key, 사라지면 null */
export function registerFloatEl(key: string, el: HTMLElement | null): void {
  if (el) floatEls.set(key, el);
  else floatEls.delete(key);
}

/** 씬에 넘겨 위치를 쓰게 한다(아직 그려지지 않았으면 undefined) */
export function floatEl(key: string): HTMLElement | undefined {
  return floatEls.get(key);
}

type HudPart = 'root' | 'chat' | 'block';

const hudParts = new Map<HTMLElement, HudPart>();
let layout: HudLayout | null = null;
const forgetLayout = () => {
  layout = null;
};
const partResize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(forgetLayout);

const partRef = (part: HudPart) => (el: HTMLElement | null) => {
  if (!el) return;
  hudParts.set(el, part);
  partResize?.observe(el);
  forgetLayout();
  return () => {
    hudParts.delete(el);
    partResize?.unobserve(el);
    forgetLayout();
  };
};

/** HUD 전체(safe-area 안쪽)의 ref */
export const hudRootRef = partRef('root');
/** 펼친 채팅의 ref. 떠 있는 버튼은 그 오른쪽에만 놓인다 */
export const hudChatRef = partRef('chat');
/** 떠 있는 버튼이 비켜 가야 하는 HUD 요소의 ref */
export const hudBlockRef = partRef('block');

/** 걸어 둔 HUD 요소의 자리. 들고 나거나 크기가 바뀐 뒤에만 다시 잰다 */
export function hudLayout(): HudLayout | null {
  if (layout) return layout;
  let root: Box | null = null;
  let chat: Box | null = null;
  const blocks: Box[] = [];
  for (const [el, part] of hudParts) {
    const r = el.getBoundingClientRect();
    const box = { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom };
    if (part === 'root') root = box;
    else if (part === 'chat') chat = box;
    else blocks.push(box);
  }
  if (root) layout = { root, chat, blocks };
  return layout;
}

export function setFloatHandler(fn: ((float: FloatAction) => void) | null): void {
  floatHandler = fn;
}

/** 버튼·E키가 부른다. 누르는 순간 떠 있는 것만 받는다 */
export function pressFloat(key: string): void {
  const float = useSandboxHud.getState().floats.find((f) => f.key === key);
  if (float) floatHandler?.(float);
}
