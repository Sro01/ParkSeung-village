import { buyHouse, houseAction, type HouseAction } from '@psv/game-core';
import { HOUSE_PRICE, type HouseResident, type ServerMessages } from '@psv/shared';
import { create } from 'zustand';
import type { RoomHandle } from '@/net/room';
import { enterHome } from './home';
import { useProgressStore } from './progress';

/** 문패를 거는 네 가지: 사기, 산 사람이 이 마을 자리 정하기, 이사, 찬 집에 같이 살기 */
export type ClaimKind = 'buy' | 'settle' | 'move' | 'join';

export interface ClaimOffer {
  kind: ClaimKind;
  price: number;
  /** 모자란 씅코인 수. 0이면 할 수 있다 */
  missing: number;
}

/** 박승마을 집 앞의 저장소: 누가 어느 집에 사는지, 사는 사람 목록, 확인 창, 자리 신청. 규칙은 game-core에만 있다 */
export interface HouseState {
  residents: readonly HouseResident[];
  /** 내 homeId. 공개 채널은 '' */
  homeId: string;
  /** 사는 사람 목록을 연 집 */
  listed: number | null;
  /** 확인 창 */
  confirm: { house: number; offer: ClaimOffer } | null;
  /** 서버의 답을 기다리는 집 */
  claiming: number | null;
}

const INITIAL: HouseState = {
  residents: [],
  homeId: '',
  listed: null,
  confirm: null,
  claiming: null,
};

export const useHouseStore = create<HouseState>()(() => ({ ...INITIAL }));

// 답이 오지 않을 때 버튼이 계속 막혀 있지 않게
const CLAIM_TIMEOUT_MS = 6000;
const TAKEN_TEXT = '방금 다른 이웃이 먼저 골랐어요. 다른 집을 골라 보세요';
const RETRY_TEXT = '집을 정하지 못했어요. 문 앞에서 다시 눌러 주세요';
const NO_ANSWER_TEXT = '답을 받지 못했어요. 문 앞에서 다시 확인해 주세요';
const DONE_TEXT: Readonly<Record<ClaimKind, string>> = {
  buy: '집을 샀어요! 문패를 걸었어요',
  settle: '이 집으로 정했어요. 문패를 걸었어요',
  move: '이사했어요! 가구도 그대로 옮겨 왔어요',
  join: '이웃과 문패를 나란히 걸었어요. 이제 같이 살아요',
};
const BOUGHT_JOIN_TEXT = '집을 샀어요! 이웃과 문패를 나란히 걸었어요';

let handle: RoomHandle | null = null;
let notify: (text: string) => void = () => undefined;
let claimTimer: ReturnType<typeof setTimeout> | undefined;
// 신청한 집 → 무엇을 하려 했는지. 시간 제한이 지나 늦게 온 답도 제대로 알리려고 답이 올 때까지 둔다
const asked = new Map<number, ClaimKind>();

/** 지금 그 집 앞에서 할 수 있는 일 */
export function houseActionAt(house: number): HouseAction | null {
  const p = useProgressStore.getState().progress;
  const { residents, homeId } = useHouseStore.getState();
  return p && houseAction(residents, homeId, house, p);
}

function offerOf(action: HouseAction | null): ClaimOffer | null {
  switch (action?.kind) {
    case 'buy':
      return { kind: 'buy', price: HOUSE_PRICE, missing: action.missing };
    case 'settle':
    case 'move':
      return { kind: action.kind, price: 0, missing: 0 };
    case 'list':
      return action.join && { kind: 'join', ...action.join };
    default:
      return null;
  }
}

/** 집 앞 행동 버튼: 내 집·이웃집은 바로 들어가고, 여럿이 살면 목록을, 문패를 거는 일은 확인 창을 연다 */
export function pressHouse(house: number): void {
  const action = houseActionAt(house);
  if (action?.kind === 'enter') enterHome();
  else if (action?.kind === 'visit') enterHome(action.resident.homeId);
  else if (action?.kind === 'list') useHouseStore.setState({ listed: house });
  else askClaim(house);
}

/** 목록에서 고른 집에 들어간다 */
export function enterResident(homeId: string): void {
  const mine = homeId === useHouseStore.getState().homeId;
  closeHouseWindows();
  enterHome(mine ? undefined : homeId);
}

/** 문패를 걸기 전에 확인 창을 띄운다 */
export function askClaim(house: number): void {
  const offer = offerOf(houseActionAt(house));
  if (!offer || offer.missing > 0 || useHouseStore.getState().claiming !== null) return;
  useHouseStore.setState({ confirm: { house, offer }, listed: null });
}

/** 목록과 확인 창을 닫는다(직접 닫기, 문 앞을 떠나거나 쫓기기 시작할 때) */
export function closeHouseWindows(): void {
  const { listed, confirm } = useHouseStore.getState();
  if (listed !== null || confirm) useHouseStore.setState({ listed: null, confirm: null });
}

function setClaiming(house: number | null): void {
  clearTimeout(claimTimer);
  if (house !== null)
    claimTimer = setTimeout(() => {
      setClaiming(null);
      notify(NO_ANSWER_TEXT);
    }, CLAIM_TIMEOUT_MS);
  useHouseStore.setState({ claiming: house });
}

/** 확인했다: 서버에 자리를 신청한다. 값은 자리를 잡았다는 답이 와야 낸다 */
export function confirmClaim(): void {
  const { confirm, claiming } = useHouseStore.getState();
  closeHouseWindows();
  if (!handle || !confirm || claiming !== null) return;
  if (handle.status !== 'connected') {
    notify(RETRY_TEXT);
    return;
  }
  asked.set(confirm.house, confirm.offer.kind);
  handle.send('claimHouse', { house: confirm.house });
  setClaiming(confirm.house);
}

function onClaimResult(result: ServerMessages['claimResult']): void {
  const kind = asked.get(result.house);
  asked.delete(result.house);
  if (useHouseStore.getState().claiming === result.house) setClaiming(null);
  if (!result.ok) {
    if (kind) notify(result.reason === 'TAKEN' ? TAKEN_TEXT : RETRY_TEXT);
    return;
  }
  let paid = false;
  let short = false;
  // 기다리는 동안에도 진행이 바뀌므로 확인 창을 열 때가 아니라 지금의 진행에서 낸다
  useProgressStore.getState().update((p) => {
    const r = buyHouse(p);
    paid = r.ok;
    short = !r.ok && r.error === 'NOT_ENOUGH_COIN';
    return r.ok ? r.progress : p;
  });
  if (short) notify('기다리는 동안 씅코인이 모자라져서 집을 사지 못했어요');
  else if (paid && kind === 'join') notify(BOUGHT_JOIN_TEXT);
  else if (kind || paid) notify(DONE_TEXT[kind ?? 'buy']);
}

/** 창을 보는 동안 자리나 씅코인이 바뀌었다: 할 수 없게 된 창은 닫는다 */
function recheckWindows(): void {
  const { listed, confirm, residents, homeId } = useHouseStore.getState();
  if (listed !== null && houseActionAt(listed)?.kind !== 'list') closeHouseWindows();
  if (!confirm) return;
  const now = offerOf(houseActionAt(confirm.house));
  if (now?.kind === confirm.offer.kind && now.price === confirm.offer.price && now.missing === 0)
    return;
  closeHouseWindows();
  const here = residents.filter((r) => r.house === confirm.house);
  // 내 문패가 걸렸으면 같이 살기에 성공한 것이라 빼앗겼다고 알리지 않는다
  const lost = here.length > 0 && !here.some((r) => r.homeId === homeId);
  if (now?.kind !== confirm.offer.kind && lost) notify(TAKEN_TEXT);
}

/** 방에 들어가면(`@/store/room`의 bind) 부른다. 반환값은 해제 */
export function bindHouse(h: RoomHandle, showNotice: (text: string) => void): () => void {
  handle = h;
  notify = showNotice;
  useHouseStore.setState({ ...INITIAL });
  const offs = [
    h.on('residents', (residents) => {
      useHouseStore.setState({ residents });
      recheckWindows();
    }),
    h.on('myHomeId', (homeId) => useHouseStore.setState({ homeId })),
    h.onEvent('claimResult', onClaimResult),
    h.onStatus((status) => {
      if (status === 'connected' || useHouseStore.getState().claiming === null) return;
      setClaiming(null);
      if (status === 'reconnecting') notify(NO_ANSWER_TEXT);
    }),
    useProgressStore.subscribe((now, prev) => {
      const a = now.progress;
      const b = prev.progress;
      if (a?.coin !== b?.coin || a?.ownedItems !== b?.ownedItems) recheckWindows();
    }),
  ];
  return () => {
    for (const off of offs) off();
    if (handle === h) handle = null;
    asked.clear();
    setClaiming(null);
    useHouseStore.setState({ ...INITIAL });
  };
}
