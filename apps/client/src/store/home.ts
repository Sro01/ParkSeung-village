import {
  buyFurniture,
  findFreeSpot,
  placeFurniture,
  placementProblem,
  rotateFurniture,
  sanitizeLayout,
  type BuyFurnitureError,
  type PlacementProblem,
} from '@psv/game-core';
import type { Home, MapId, PlacedFurniture } from '@psv/shared';
import { create } from 'zustand';
import { api } from '@/net/api';
import type { RoomHandle } from '@/net/room';
import type { SandboxScene } from '@/render/sandbox/sandboxScene';
import { useProgressStore } from './progress';

/** 마이룸의 저장소: 101동 현관의 집 목록, 지금 들어와 있는 집, 꾸미기 모드. 배치 규칙은 game-core에만 있다 */
export interface HomeState {
  /** 101동 현관의 집 목록 시트 */
  doorOpen: boolean;
  homes: { status: 'idle' | 'loading' | 'ready' | 'error'; list: readonly Home[] };
  entering: boolean;
  /** 마이룸 안이 아니면 null */
  room: { mine: boolean; ownerName: string; catHere: boolean } | null;
  /** 꾸미기 모드(주인만) */
  editing: boolean;
  selectedId: string | null;
  /** 끌고 있는 자리에 못 놓는 이유 */
  problem: PlacementProblem | null;
  shopOpen: boolean;
}

const INITIAL: HomeState = {
  doorOpen: false,
  homes: { status: 'idle', list: [] },
  entering: false,
  room: null,
  editing: false,
  selectedId: null,
  problem: null,
  shopOpen: false,
};

export const useHomeStore = create<HomeState>()(() => ({ ...INITIAL }));

/** 옮겨 갈 곳. home은 map이 myroom일 때 들어갈 집(생략 = 내 집) */
export interface Destination {
  map: MapId;
  home?: string;
}

type Layout = readonly PlacedFurniture[];

// 서버는 배치를 초당 3번까지만 받는다. 빨리 여러 번 돌려도 마지막 배치가 버려지지 않게 묶어 보낸다
const SEND_INTERVAL_MS = 400;

let handle: RoomHandle | null = null;
// 맵 이동은 @/store/room이 bindHome으로 넘겨준다(그쪽이 이 모듈을 가져오므로 거꾸로는 못 가져온다)
let travel: ((to: Destination) => Promise<void>) | null = null;
let flush: (() => void) | null = null;

const isMine = () => useHomeStore.getState().room?.mine === true;

function myLayout(): Layout {
  const p = useProgressStore.getState().progress;
  return p ? sanitizeLayout(p.homeLayout, p.ownedItems) : [];
}

function saveLayout(homeLayout: Layout): void {
  useProgressStore.getState().update((p) => ({ ...p, homeLayout: [...homeLayout] }));
}

// ---- 101동 현관 ----

/** 집 목록 시트를 연다. 101동이 열린 친구 마을에서만 열린다 */
export function openDoor(): void {
  if (handle?.kind !== 'friend' || handle.map !== 'dong101') return;
  useHomeStore.setState({ doorOpen: true });
  void refreshHomes();
}

export function closeDoor(): void {
  useHomeStore.setState({ doorOpen: false });
}

export async function refreshHomes(): Promise<void> {
  const h = handle;
  const p = useProgressStore.getState().progress;
  if (!h?.code || !p) return;
  const { list } = useHomeStore.getState().homes;
  useHomeStore.setState({ homes: { status: 'loading', list } });
  const res = await api.homes(h.code, p.playerId);
  // 기다리는 동안 방을 옮겼다
  if (handle !== h) return;
  useHomeStore.setState({
    homes: res.ok ? { status: 'ready', list: res.data.homes } : { status: 'error', list },
  });
}

/** 집에 들어간다(생략 = 내 집). 실패하면 101동으로 돌아오고 안내는 맵 이동 쪽이 띄운다 */
export async function enterHome(homeId?: string): Promise<void> {
  const { entering, homes } = useHomeStore.getState();
  if (!travel || entering || handle?.kind !== 'friend' || handle.map !== 'dong101') return;
  const mine = homes.list.some((h) => h.homeId === homeId && h.mine);
  useHomeStore.setState({ entering: true });
  try {
    await travel({ map: 'myroom', ...(homeId && !mine ? { home: homeId } : {}) });
  } finally {
    useHomeStore.setState({ entering: false });
  }
}

export function leaveHome(): void {
  if (handle?.map === 'myroom') void travel?.({ map: 'dong101' });
}

// ---- 꾸미기 ----

export function setEditing(on: boolean): void {
  if (on) {
    if (isMine()) useHomeStore.setState({ editing: true });
    return;
  }
  useHomeStore.setState({ editing: false, selectedId: null, problem: null, shopOpen: false });
}

export function setShopOpen(on: boolean): void {
  useHomeStore.setState({ shopOpen: on && isMine() });
}

export function selectFurniture(id: string | null): void {
  if (id !== null && (!isMine() || !myLayout().some((f) => f.id === id))) return;
  useHomeStore.setState({ selectedId: id });
}

/** 가진 가구를 빈자리에 꺼내 놓고 고른다(이미 놓았으면 고르기만). 자리가 없으면 false */
export function takeOut(id: string): boolean {
  const p = useProgressStore.getState().progress;
  if (!isMine() || !p?.ownedItems.includes(id)) return false;
  const layout = myLayout();
  if (!layout.some((f) => f.id === id)) {
    const spot = findFreeSpot(layout, id);
    if (!spot) return false;
    saveLayout(placeFurniture(layout, spot));
  }
  useHomeStore.setState({ selectedId: id });
  return true;
}

/** 옮긴 가구를 그 자리에 놓는다(3D에서 끌어 놓기). 못 놓는 자리면 false */
export function placeAt(item: PlacedFurniture): boolean {
  const layout = myLayout();
  if (!isMine() || !layout.some((f) => f.id === item.id) || placementProblem(layout, item))
    return false;
  saveLayout(placeFurniture(layout, item));
  return true;
}

/** 못 돌리면 false */
export function rotateSelected(): boolean {
  const { selectedId } = useHomeStore.getState();
  const item = myLayout().find((f) => f.id === selectedId);
  return item !== undefined && placeAt(rotateFurniture(item));
}

/** 방에서 치운다(소유는 그대로) */
export function putAwaySelected(): void {
  const { selectedId } = useHomeStore.getState();
  if (!selectedId || !isMine()) return;
  saveLayout(myLayout().filter((f) => f.id !== selectedId));
  useHomeStore.setState({ selectedId: null });
}

export function purchase(id: string): BuyFurnitureError | null {
  const p = useProgressStore.getState().progress;
  if (!p) return 'UNKNOWN_ITEM';
  const r = buyFurniture(p, id);
  if (!r.ok) return r.error;
  useProgressStore.getState().update(() => r.progress);
  return null;
}

/** 씅질이를 부르거나 배웅한다. 친밀도 단계는 서버가 본다 */
export function setCatInvited(here: boolean): void {
  if (isMine()) handle?.send('inviteCat', { here });
}

// ---- 방·씬과 잇기(@/store/room이 부른다) ----

/** 묶어 보내려고 미뤄 둔 배치를 바로 보낸다. 방을 떠나기 직전에 부른다(남은 손님이 옛 배치를 보지 않게) */
export function flushHomeLayout(): void {
  flush?.();
}

/** 방에 들어가면 부른다. 반환값은 해제(집 상태를 비운다) */
export function bindHome(h: RoomHandle, go: (to: Destination) => Promise<void>): () => void {
  handle = h;
  travel = go;
  const reset = () =>
    // 집으로 옮겨 가는 동안에도 방이 갈리므로 entering은 enterHome이 끝낸다
    useHomeStore.setState({ ...INITIAL, entering: useHomeStore.getState().entering });
  reset();
  const offs = h.map === 'myroom' ? bindRoom(h) : [];
  return () => {
    for (const off of offs) off();
    if (handle === h) {
      handle = null;
      travel = null;
    }
    reset();
  };
}

function bindRoom(h: RoomHandle): (() => void)[] {
  let owner = '';
  let ownerName = '';
  let catHere = false;

  let sendTimer: ReturnType<typeof setTimeout> | undefined;

  const sendLayout = () => {
    clearTimeout(sendTimer);
    sendTimer = undefined;
    // 끊긴 동안은 보내지 않는다: 다시 붙으면 아래 onStatus가 보낸다
    if (isMine() && h.status === 'connected') h.send('homeLayout', { layout: [...myLayout()] });
  };
  const refresh = () => {
    const prev = useHomeStore.getState().room;
    // homeId 없이 들어왔으면 내 집이다. 이름으로 골라 들어왔으면 서버가 알려 준 주인으로 안다
    const mine = h.home === null || (owner !== '' && owner === h.sessionId);
    if (prev?.mine === mine && prev.ownerName === ownerName && prev.catHere === catHere) return;
    useHomeStore.setState({ room: { mine, ownerName, catHere } });
    if (!mine && prev?.mine) setEditing(false);
    if (mine && !prev?.mine) sendLayout();
  };
  refresh();
  flush = () => {
    if (sendTimer !== undefined) sendLayout();
  };
  return [
    h.on('self', refresh),
    h.on('homeOwner', (v) => {
      owner = v;
      refresh();
    }),
    h.on('homeOwnerName', (v) => {
      ownerName = v;
      refresh();
    }),
    h.on('catHere', (v) => {
      catHere = v;
      refresh();
    }),
    // 새 자리로 다시 붙으면 서버가 들고 있던 배치가 옛것일 수 있다
    h.onStatus((status) => {
      if (status === 'connected') sendLayout();
    }),
    onMyLayoutChange(() => {
      sendTimer ??= setTimeout(sendLayout, SEND_INTERVAL_MS);
    }),
    () => {
      clearTimeout(sendTimer);
      flush = null;
    },
  ];
}

function onMyLayoutChange(cb: () => void): () => void {
  return useProgressStore.subscribe((now, prev) => {
    if (now.progress?.homeLayout !== prev.progress?.homeLayout) cb();
  });
}

/**
 * 마이룸 씬에 배치·꾸미기 상태를 넘긴다. 내 집은 서버 왕복을 기다리지 않게 내 진행의 배치를,
 * 남의 집은 서버가 알려 준 배치를 보인다. 반환값은 해제
 */
export function driveHomeScene(h: RoomHandle, scene: SandboxScene): () => void {
  let remote: Layout = [];
  const showLayout = () => scene.setHomeLayout(isMine() ? myLayout() : remote);
  const showEdit = () => {
    const { editing, selectedId } = useHomeStore.getState();
    scene.setHomeEdit(editing, selectedId);
  };
  const offs = [
    h.on('homeLayout', (layout) => {
      remote = layout;
      if (!isMine()) showLayout();
    }),
    onMyLayoutChange(() => {
      if (isMine()) showLayout();
    }),
    useHomeStore.subscribe((now, prev) => {
      if (now.room?.mine !== prev.room?.mine) showLayout();
      if (now.editing !== prev.editing || now.selectedId !== prev.selectedId) showEdit();
    }),
  ];
  showLayout();
  showEdit();
  return () => {
    for (const off of offs) off();
  };
}
