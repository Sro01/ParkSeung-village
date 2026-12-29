import { buyBugeo, canClaimStatue, claimStatue } from '@psv/game-core';
import {
  GROUND_SEAT,
  isExclusiveInteraction,
  MAPS,
  type InteractionId,
  type PortalMap,
} from '@psv/shared';
import { useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { purr } from '@/audio/audio';
import type { RoomHandle } from '@/net/room';
import { flyCoins } from '@/render/coinFly';
import type { FloatSpot } from '@/render/sandbox/sandboxRules';
import {
  EMPTY_STATUS,
  actKeyTarget,
  decideCatAction,
  floatAction,
  reduceCatMessage,
  sameFloatActions,
  type CatAction,
  type CatMessage,
  type FloatAction,
  type MenuItem,
  type SceneStatus,
} from './catFlow';
import { leaveHome, toggleLight, useHomeStore } from './home';
import { closeHouseWindows, houseActionAt, pressHouse, useHouseStore } from './house';
import { pressFloat, setFloatHandler, useSandboxHud } from './hud';
import { useProgressStore } from './progress';
import { useRoomStore } from './roomState';
import { useSessionStore } from './session';
import { openSnowman, useSnowStore } from './snow';
import { eatTreat, takeTreat } from './treats';

interface CatToast {
  key: number;
  text: string;
  /** 없으면 안내의 기본 시간 */
  durationMs?: number | undefined;
}

/**
 * 씅질이 상호작용 흐름의 저장소. 화면이 읽는 값만 둔다(프레임 값 없음).
 * 서버 메시지 → 진행 반영은 `catFlow.reduceCatMessage` 한 곳에서 하고, 여기서는 그 결과를 저장소·알림에 옮긴다.
 */
export interface CatFlowState {
  /** 씬이 알려 준 내 주변(바뀔 때만) */
  status: SceneStatus;
  menuOpen: boolean;
  /** 부채꼴 왼쪽 씅질이 버튼. null이면 숨김 */
  catAction: CatAction | null;
  /** 답을 기다리는 상호작용 */
  pending: InteractionId | null;
  /** 연타 UI. chase = 쫓기는 중 북어를 드린 뒤(실패해도 다시 할 수 있다) */
  patMash: { key: number; reason: 'pat' | 'bugeo' | 'chase' } | null;
  /** 지금 맵의 석상에서 오늘 씅코인을 받을 수 있다 */
  statueReady: boolean;
  /** 쫓기는 중 북어가 받아들여져 팡팡만 하면 되는 상태 */
  chasePatReady: boolean;
  /** 내가 쫓기기 시작한 시각(Date.now). 배너의 N일째가 여기서 센다 */
  chasedSince: number | null;
  levelUp: { key: number; level: number; name: string; unlocked: string[]; coin: number } | null;
  gain: { key: number; amount: number } | null;
  /** 화면이 띄우고 비우는 짧은 안내 */
  toasts: readonly CatToast[];
}

const INITIAL: CatFlowState = {
  status: EMPTY_STATUS,
  menuOpen: false,
  catAction: null,
  pending: null,
  patMash: null,
  statueReady: false,
  chasePatReady: false,
  chasedSince: null,
  levelUp: null,
  gain: null,
  toasts: [],
};

export const useCatStore = create<CatFlowState>()(() => ({ ...INITIAL }));

// 서버가 답을 주지 않을 때 메뉴가 계속 막혀 있지 않게. 씅질이가 걸어오는 시간(최대 20초)보다 길다
const PENDING_TIMEOUT_MS = 30_000;
// 석상 곁에 선 채로 날짜가 바뀌어도 버튼이 따라오게 다시 본다
const DAY_CHECK_MS = 1000;

let handle: RoomHandle | null = null;
// 포털 버튼이 부르는 맵 이동(@/store/room이 bindCatFlow로 넘겨준다. 그쪽이 이 모듈을 가져오므로 거꾸로는 못 가져온다)
let travel: ((map: PortalMap) => void) | null = null;
// 분신 씅질이 아치 버튼이 부르는 입장. `@/store/clone`도 거꾸로 이 모듈에 기대고 있어 앱이 이어 준다
let enterClone: ((code: string) => void) | null = null;
// 씬이 찾은 물건·장소. 버튼 글자는 씅코인·이웃 등이 바뀔 때마다 여기서 다시 정한다
let spots: readonly FloatSpot[] = [];
let key = 0;
let pendingTimer: ReturnType<typeof setTimeout> | null = null;

function pushToast(text: string, durationMs?: number): void {
  useCatStore.setState((s) => ({ toasts: [...s.toasts, { key: ++key, text, durationMs }] }));
}

/** 씅질이 말고 마을 일(장식·반전·이동)의 짧은 안내도 같은 줄로 띄운다 */
export function showToast(text: string, durationMs?: number): void {
  pushToast(text, durationMs);
}

/** 화면이 안내를 띄운 뒤 비운다 */
export function takeCatToasts(): CatToast[] {
  const { toasts } = useCatStore.getState();
  if (toasts.length) useCatStore.setState({ toasts: [] });
  return [...toasts];
}

/** 버튼 상태를 다시 정한다(씬 상태·씅코인·가진 것·석상 받은 날·추격 팡팡 준비·집 주민이 바뀔 때) */
function refreshAction(): void {
  const { status, chasePatReady } = useCatStore.getState();
  const { chased } = status;
  const p = useProgressStore.getState().progress;
  const statueReady =
    handle !== null &&
    MAPS[handle.map].statue !== null &&
    p !== null &&
    canClaimStatue(p, Date.now());
  // 꾸미는 동안에는 꾸미기 화면이 온다
  const editing = useHomeStore.getState().editing;
  const items = { bugeo: p?.bugeo ?? 0, coin: p?.coin ?? 0 };
  useCatStore.setState({
    statueReady,
    catAction: editing ? null : decideCatAction(status, { ...items, chasePatReady, statueReady }),
  });
  const claiming = useHouseStore.getState().claiming !== null;
  const ctx = { chased, statueReady, houseAt: houseActionAt, claiming };
  const floats = editing ? [] : spots.flatMap((spot) => floatAction(spot, ctx) ?? []);
  if (!sameFloatActions(floats, useSandboxHud.getState().floats))
    useSandboxHud.setState({ floats });
}

function setPending(id: InteractionId | null): void {
  if (pendingTimer) clearTimeout(pendingTimer);
  pendingTimer = id ? setTimeout(() => setPending(null), PENDING_TIMEOUT_MS) : null;
  useCatStore.setState({ pending: id });
}

/** 씬이 내 주변 상태가 바뀔 때 부른다 */
export function setSceneStatus(status: SceneStatus): void {
  const prev = useCatStore.getState();
  const patch: Partial<CatFlowState> = { status };
  if (status.chased && !prev.status.chased) patch.chasedSince = Date.now();
  if (!status.chased && prev.status.chased) {
    patch.chasedSince = null;
    patch.chasePatReady = false;
    if (prev.patMash?.reason === 'chase') patch.patMash = null;
  }
  // 문 앞을 떠났거나 씅질이부터 달래야 하게 되면 집 목록·확인 창도 닫는다
  if (
    status.house !== prev.status.house ||
    (status.demandedMe && !prev.status.demandedMe) ||
    (status.chased && !prev.status.chased)
  )
    closeHouseWindows();
  useCatStore.setState(patch);
  refreshAction();
}

/** 부채꼴과 물건·장소 버튼을 숨기고 누름도 받지 않는 때(시트·대화상자·씅질이 메뉴가 덮었거나 연타·연출·이동 중이거나 끊겼다) */
export function floatsCovered(): boolean {
  const hud = useSandboxHud.getState();
  const cat = useCatStore.getState();
  const { listed, confirm } = useHouseStore.getState();
  return (
    hud.scene !== 'ready' ||
    hud.reveal !== null ||
    hud.travel !== null ||
    hud.menuOpen ||
    hud.villageOpen ||
    cat.menuOpen ||
    cat.patMash !== null ||
    useSnowStore.getState().editing !== null ||
    useHomeStore.getState().shopOpen ||
    listed !== null ||
    confirm !== null ||
    useSessionStore.getState().settingsOpen ||
    useRoomStore.getState().status !== 'connected'
  );
}

const COVER_STORES = [
  useSandboxHud,
  useHomeStore,
  useHouseStore,
  useSessionStore,
  useCatStore,
  useRoomStore,
  useSnowStore,
];

function onCoverChange(cb: () => void): () => void {
  const offs = COVER_STORES.map((store) => store.subscribe(cb));
  return () => {
    for (const off of offs) off();
  };
}

export function setCloneEntry(fn: (code: string) => void): void {
  enterClone = fn;
}

export const useFloatsCovered = (): boolean => useSyncExternalStore(onCoverChange, floatsCovered);

/** 씬이 곁의 물건·장소가 바뀔 때 부른다 */
export function setFloats(next: readonly FloatSpot[]): void {
  spots = handle ? next : [];
  refreshAction();
}

function runFloat(float: FloatAction): void {
  if (!handle || float.disabled || floatsCovered()) return;
  switch (float.kind) {
    case 'portal':
      if (handle.map === 'myroom') leaveHome();
      else travel?.(float.target);
      return;
    case 'snowman':
      openSnowman(float.target);
      return;
    case 'treat':
      takeTreat(float.target);
      return;
    case 'house':
      pressHouse(float.target);
      return;
    case 'statue':
      takeStatueCoin();
      return;
    case 'minigame':
      useSessionStore.getState().startMinigame(float.target);
      return;
    case 'clone':
      if (handle.code) enterClone?.(handle.code);
      return;
    case 'switchOn':
    case 'switchOff':
      toggleLight(float.target);
      return;
    default:
      handle.send('seat', { seat: float.target });
  }
}

/** 채팅창의 🪑: 서 있던 바닥에 앉는다. 일어나기는 걷기·점프만 한다 */
export function sitOnGround(): void {
  if (!useCatStore.getState().status.canSit || floatsCovered()) return;
  handle?.send('seat', { seat: GROUND_SEAT });
}

function handleMessage(msg: CatMessage): void {
  const h = handle;
  const p = useProgressStore.getState().progress;
  if (!h || !p) return;
  const { status } = useCatStore.getState();
  const r = reduceCatMessage(p, msg, {
    nowMs: Date.now(),
    selfId: h.sessionId,
    chased: status.chased,
    myExclusive: status.exclusive,
    nameOf: (id) => h.state.players.get(id)?.nickname ?? '주민',
  });
  if (r.progress !== p) useProgressStore.getState().update(() => r.progress);
  if (msg.type === 'interactResult') setPending(null);
  if (
    msg.type === 'catEvent' &&
    msg.event.type === 'chaseEnd' &&
    msg.event.playerId === h.sessionId
  ) {
    useCatStore.setState({ chasePatReady: false });
  }
  for (const n of r.notices) {
    if (n.kind === 'toast') pushToast(n.text);
    else if (n.kind === 'gain') useCatStore.setState({ gain: { key: ++key, amount: n.amount } });
    else if (n.kind === 'levelUp') {
      useCatStore.setState({
        levelUp: { key: ++key, level: n.level, name: n.name, unlocked: n.unlocked, coin: n.coin },
      });
      if (n.coin > 0) flyCoins('card', n.coin);
    } else {
      const chase = useCatStore.getState().status.chased;
      useCatStore.setState({
        patMash: { key: ++key, reason: chase ? 'chase' : n.reason },
        chasePatReady: chase,
        menuOpen: false,
      });
    }
  }
  refreshAction();
}

/** 방에 들어가면(`@/store/room`의 bind) 서버 메시지를 이 흐름에 잇는다. 반환값은 해제 */
export function bindCatFlow(h: RoomHandle, travelTo: (map: PortalMap) => void): () => void {
  handle = h;
  travel = travelTo;
  setFloatHandler(runFloat);
  useCatStore.setState({ ...INITIAL });
  const dayCheck = setInterval(() => {
    if (useCatStore.getState().status.statue) refreshAction();
  }, DAY_CHECK_MS);
  const offs = [
    h.onEvent('interactResult', (m) => handleMessage({ type: 'interactResult', ...m })),
    h.onEvent('affinityGrant', (m) => handleMessage({ type: 'affinityGrant', source: m.source })),
    h.onEvent('catEvent', (event) => handleMessage({ type: 'catEvent', event })),
    h.onEvent('toast', (toast) => handleMessage({ type: 'toast', toast })),
    h.on('catHere', (here) => {
      if (!here) closeCatMenu();
    }),
    // 끊기면 서버가 부름을 거두고 답하지 않는다
    h.onStatus((status) => {
      if (status !== 'connected') setPending(null);
    }),
    useProgressStore.subscribe((now, prev) => {
      const a = now.progress;
      const b = prev.progress;
      if (
        a?.bugeo !== b?.bugeo ||
        a?.coin !== b?.coin ||
        a?.ownedItems !== b?.ownedItems ||
        a?.statueDay !== b?.statueDay
      )
        refreshAction();
    }),
    useHouseStore.subscribe((now, prev) => {
      if (
        now.residents !== prev.residents ||
        now.homeId !== prev.homeId ||
        now.claiming !== prev.claiming
      )
        refreshAction();
    }),
    useHomeStore.subscribe((now, prev) => {
      if (now.editing === prev.editing) return;
      if (now.editing) closeCatMenu();
      refreshAction();
    }),
  ];
  return () => {
    clearInterval(dayCheck);
    for (const off of offs) off();
    if (handle === h) {
      handle = null;
      travel = null;
      setFloatHandler(null);
      setFloats([]);
    }
    setPending(null);
    useCatStore.setState({ ...INITIAL });
  };
}

export function closeCatMenu(): void {
  useCatStore.setState({ menuOpen: false });
}

/** 메뉴 항목을 골랐다: 서버에 보내고 답(interactResult)을 기다린다 */
export function chooseInteraction(item: Pick<MenuItem, 'id' | 'kind'>): void {
  const h = handle;
  if (!h || useCatStore.getState().pending) return;
  useCatStore.setState({ menuOpen: false });
  if (item.kind === 'end') {
    h.send('endExclusive', {});
    return;
  }
  // 드릴 북어가 없으면 씅코인으로 하나 사서 드린다(거절되면 산 북어는 남는다)
  if (item.id === 'giveBugeo')
    useProgressStore.getState().update((p) => (p.bugeo > 0 ? p : (buyBugeo(p) ?? p)));
  if (item.kind === 'request' && isExclusiveInteraction(item.id)) {
    h.send('requestExclusive', { kind: item.id });
  } else {
    h.send('interact', { interaction: item.id });
  }
  setPending(item.id);
}

/** 연타 UI가 끝났다: 결과를 한 번 보낸다 */
export function finishPatMash(result: { taps: number; windowMs: number }, success: boolean): void {
  const { patMash } = useCatStore.getState();
  if (!patMash) return;
  handle?.send('patResult', result);
  useCatStore.setState({ patMash: null });
  if (success) {
    purr(2000);
    if (patMash.reason !== 'chase') pushToast('이장님이 기분 좋아 보인다');
  } else if (patMash.reason === 'chase') pushToast('조금 모자랐다! 다시 궁디팡팡!');
  refreshAction();
}

export function dismissLevelUp(): void {
  useCatStore.setState({ levelUp: null });
}

/** 부채꼴의 씅질이 버튼. 부른 씅질이가 오는 동안에는 받지 않는다 */
export function pressCatButton(): void {
  const { catAction, pending } = useCatStore.getState();
  if (!catAction || catAction.disabled || pending || floatsCovered()) return;
  if (catAction.kind === 'menu') useCatStore.setState({ menuOpen: true });
  else if (catAction.kind === 'giveBugeo') chooseInteraction({ id: 'giveBugeo', kind: 'interact' });
  else useCatStore.setState({ patMash: { key: ++key, reason: 'chase' } });
}

const actTarget = (): string | null => {
  const { menuOpen, catAction, pending, status } = useCatStore.getState();
  const { floats } = useSandboxHud.getState();
  return actKeyTarget({ menuOpen, catAction, pending: pending !== null, status, floats });
};

/** 지금 E키가 누를 것(`actKeyTarget`). PC 키 안내를 그 버튼에만 붙인다 */
export const useActTarget = (): string | null => useSyncExternalStore(onCoverChange, actTarget);

/** 행동 키(E) */
export function pressActKey(): void {
  const target = actTarget();
  if (target === 'menu') closeCatMenu();
  else if (target === 'cat') pressCatButton();
  else if (target === 'treat') {
    if (!floatsCovered()) eatTreat();
  } else if (target) pressFloat(target);
}

function takeStatueCoin(): void {
  let gained = 0;
  useProgressStore.getState().update((p) => {
    const r = claimStatue(p, Date.now());
    gained = r.gained;
    return r.progress;
  });
  if (gained === 0) return;
  pushToast(`이장님 석상이 씅코인을 주셨다! (+${gained})`);
  flyCoins('statue', gained);
}
