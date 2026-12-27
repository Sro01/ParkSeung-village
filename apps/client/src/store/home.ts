import {
  buyFurniture,
  findFreeSpot,
  placeFurniture,
  placementProblem,
  rotateFurniture,
  sanitizeLayout,
  sanitizeStyle,
  type BuyFurnitureError,
  type PlacementProblem,
} from '@psv/game-core';
import {
  DEFAULT_HOME_STYLE,
  homeStyleDef,
  ROOM_LIGHT_ID,
  type HomeStyle,
  type MapId,
  type PlacedFurniture,
} from '@psv/shared';
import { create } from 'zustand';
import type { RoomHandle } from '@/net/room';
import type { SandboxScene } from '@/render/sandbox/sandboxScene';
import { useProgressStore } from './progress';

/** 마이룸의 저장소: 지금 들어와 있는 집, 꾸미기 모드. 마을의 집을 사고 고르는 일은 `./house`가 맡는다. 배치 규칙은 game-core에만 있다 */
export interface HomeState {
  /** 마이룸 안이 아니면 null. homeId는 이 집의 것(나갈 때 그 문 앞에 서게) */
  room: { homeId: string; mine: boolean; ownerName: string; catHere: boolean } | null;
  /** 꾸미기 모드(주인만) */
  editing: boolean;
  selectedId: string | null;
  /** 끌고 있는 자리에 못 놓는 이유 */
  problem: PlacementProblem | null;
  shopOpen: boolean;
  /** 방 전체 불(마이룸 밖에서는 true) */
  roomLightOn: boolean;
}

const INITIAL: HomeState = {
  room: null,
  editing: false,
  selectedId: null,
  problem: null,
  shopOpen: false,
  roomLightOn: true,
};

export const useHomeStore = create<HomeState>()(() => ({ ...INITIAL }));

export interface Destination {
  map: MapId;
  /** map이 myroom일 때 들어갈 집(homeId). 없으면 내 집 */
  home?: string;
  /** map이 parkseung일 때 방금 나온 집(homeId). 그 문 앞에서 시작한다 */
  fromHome?: string;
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

function myStyle(): HomeStyle {
  const p = useProgressStore.getState().progress;
  return p ? sanitizeStyle(p.homeStyle, p.ownedItems) : DEFAULT_HOME_STYLE;
}

function saveLayout(homeLayout: Layout): void {
  useProgressStore.getState().update((p) => ({ ...p, homeLayout: [...homeLayout] }));
}

// ---- 드나들기 ----

/** 박승마을 집 문으로 들어간다(생략 = 내 집). 실패하면 그 문 앞으로 돌아오고 안내는 맵 이동 쪽이 띄운다 */
export function enterHome(homeId?: string): void {
  if (handle?.kind !== 'friend' || handle.map !== 'parkseung') return;
  void travel?.({ map: 'myroom', ...(homeId ? { home: homeId } : {}) });
}

/** 나온 집의 문 앞에 선다 */
export function leaveHome(): void {
  const homeId = useHomeStore.getState().room?.homeId;
  if (handle?.map === 'myroom')
    void travel?.({ map: 'parkseung', ...(homeId ? { fromHome: homeId } : {}) });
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
  applyStyle(id);
  return null;
}

/** 가진(또는 기본) 벽지·바닥을 바르거나 액자를 건다. 그런 것이 아니거나 가지지 않았으면 false */
export function applyStyle(id: string): boolean {
  const p = useProgressStore.getState().progress;
  const def = homeStyleDef(id);
  if (!p || !def || !isMine()) return false;
  const next = { ...myStyle(), [def.slot]: def.id };
  if (sanitizeStyle(next, p.ownedItems)[def.slot] !== def.id) return false;
  useProgressStore.getState().update((q) => ({ ...q, homeStyle: next }));
  return true;
}

// ---- 불(주인·손님 누구나) ----

/** 불·가전 하나를 켜고 끈다. 결과는 서버 상태(lightsOff)로 돌아온다 */
export function toggleLight(id: string): void {
  if (handle?.map !== 'myroom') return;
  handle.send('switchLight', { id, on: [...(handle.state.lightsOff ?? [])].includes(id) });
}

export function toggleRoomLight(): void {
  toggleLight(ROOM_LIGHT_ID);
}

/** 씅질이를 부르거나 배웅한다(손님도). 누가 할 수 있는지는 서버가 본다 */
export function setCatInvited(here: boolean): void {
  if (handle?.map === 'myroom') handle.send('inviteCat', { here });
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
  const reset = () => useHomeStore.setState({ ...INITIAL });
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
  let homeId = '';
  let owner = '';
  let ownerName = '';
  let catHere = false;

  let sendTimer: ReturnType<typeof setTimeout> | undefined;

  const sendLayout = () => {
    clearTimeout(sendTimer);
    sendTimer = undefined;
    // 끊긴 동안은 보내지 않는다: 다시 붙으면 아래 onStatus가 보낸다
    if (isMine() && h.status === 'connected')
      h.send('homeLayout', { layout: [...myLayout()], style: myStyle() });
  };
  const refresh = () => {
    const prev = useHomeStore.getState().room;
    // homeId 없이 들어왔으면 내 집이다. 이름으로 골라 들어왔으면 서버가 알려 준 주인으로 안다
    const mine = h.home === null || (owner !== '' && owner === h.sessionId);
    if (
      prev?.homeId === homeId &&
      prev.mine === mine &&
      prev.ownerName === ownerName &&
      prev.catHere === catHere
    )
      return;
    useHomeStore.setState({ room: { homeId, mine, ownerName, catHere } });
    if (!mine && prev?.mine) setEditing(false);
    if (mine && !prev?.mine) sendLayout();
  };
  refresh();
  flush = () => {
    if (sendTimer !== undefined) sendLayout();
  };
  return [
    h.on('self', refresh),
    h.on('homeId', (v) => {
      homeId = v;
      refresh();
    }),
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
    h.on('lightsOff', (off) => {
      useHomeStore.setState({ roomLightOn: !off.includes(ROOM_LIGHT_ID) });
    }),
    // 새 자리로 다시 붙으면 서버가 들고 있던 배치가 옛것일 수 있다
    h.onStatus((status) => {
      if (status === 'connected') sendLayout();
    }),
    onMyHomeChange(() => {
      sendTimer ??= setTimeout(sendLayout, SEND_INTERVAL_MS);
    }),
    () => {
      clearTimeout(sendTimer);
      flush = null;
    },
  ];
}

/** 내 가구 배치나 벽지·바닥·액자가 바뀔 때 */
function onMyHomeChange(cb: () => void): () => void {
  return useProgressStore.subscribe((now, prev) => {
    const a = now.progress;
    const b = prev.progress;
    if (a?.homeLayout !== b?.homeLayout || a?.homeStyle !== b?.homeStyle) cb();
  });
}

/**
 * 마이룸 씬에 배치·벽지·불·꾸미기 상태를 넘긴다. 내 집은 서버 왕복을 기다리지 않게 내 진행의 것을,
 * 남의 집은 서버가 알려 준 것을 보인다. 반환값은 해제
 */
export function driveHomeScene(h: RoomHandle, scene: SandboxScene): () => void {
  let remote: Layout = [];
  const style = { wall: '', floor: '', frame: '' };
  const show = () => {
    scene.setHomeLayout(isMine() ? myLayout() : remote);
    scene.setHomeStyle(isMine() ? myStyle() : sanitizeStyle(style));
  };
  const showEdit = () => {
    const { editing, selectedId } = useHomeStore.getState();
    scene.setHomeEdit(editing, selectedId);
  };
  const offs = [
    h.on('homeLayout', (layout) => {
      remote = layout;
      if (!isMine()) show();
    }),
    h.on('homeWall', (wall) => {
      style.wall = wall;
      if (!isMine()) show();
    }),
    h.on('homeFloor', (floor) => {
      style.floor = floor;
      if (!isMine()) show();
    }),
    h.on('homeFrame', (frame) => {
      style.frame = frame;
      if (!isMine()) show();
    }),
    h.on('lightsOff', (off) => scene.setLightsOff(off)),
    onMyHomeChange(() => {
      if (isMine()) show();
    }),
    useHomeStore.subscribe((now, prev) => {
      if (now.room?.mine !== prev.room?.mine) show();
      if (now.editing !== prev.editing || now.selectedId !== prev.selectedId) showEdit();
    }),
  ];
  show();
  showEdit();
  return () => {
    for (const off of offs) off();
  };
}
