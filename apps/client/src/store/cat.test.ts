import { createProgress, GROUND_SEAT, HOUSE_ITEM_ID, type ServerMessages } from '@psv/shared';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { RoomHandle } from '@/net/room';
import {
  bindCatFlow,
  chooseInteraction,
  finishPatMash,
  pressActKey,
  pressCatButton,
  pressSandboxAction,
  pressSit,
  setFloats,
  setSceneStatus,
  takeCatToasts,
  useCatStore,
} from './cat';
import { EMPTY_STATUS } from './catFlow';
import { useHomeStore } from './home';
import { useHouseStore } from './house';
import { pressFloat, useSandboxHud } from './hud';
import { useProgressStore } from './progress';
import { useRoomStore } from './roomState';
import { useSessionStore } from './session';

vi.mock('@/audio/audio', () => ({ purr: vi.fn() }));
const flyCoins = vi.hoisted(() => vi.fn());
vi.mock('@/render/coinFly', () => ({ flyCoins }));
vi.mock('@/persistence/backupSync', () => ({
  scheduleBackup: vi.fn(),
  cancelPendingBackup: vi.fn(),
  installBackupOnHide: () => () => undefined,
  onBackupSaved: () => () => undefined,
}));

type Listener = (payload: never) => void;

function fakeHandle() {
  const listeners = new Map<string, Set<Listener>>();
  const sent: [string, unknown][] = [];
  const on = (type: string, cb: Listener) => {
    const set = listeners.get(type) ?? new Set();
    set.add(cb);
    listeners.set(type, set);
    return () => set.delete(cb);
  };
  const handle = {
    sessionId: 'me',
    map: 'parkseung',
    state: {
      players: new Map([
        ['me', { nickname: '고양이집사' }],
        ['b', { nickname: '츄르셔틀' }],
      ]),
    },
    send: (type: string, payload: unknown) => sent.push([type, payload]),
    onEvent: on,
    on,
    onStatus: (cb: Listener) => on('status', cb),
  } as unknown as RoomHandle;
  const emit = <K extends keyof ServerMessages>(type: K, payload: ServerMessages[K]) => {
    for (const cb of listeners.get(type) ?? []) (cb as (p: ServerMessages[K]) => void)(payload);
  };
  const fire = (type: 'catHere' | 'status', value: unknown) => {
    for (const cb of listeners.get(type) ?? []) (cb as (v: unknown) => void)(value);
  };
  return { handle, sent, emit, fire };
}

const EMPTY_HOUSE = useHouseStore.getState();
let net: ReturnType<typeof fakeHandle>;
const travel = vi.fn();
let unbind: () => void;

const hud = useSandboxHud.setState;
const home = useHomeStore.setState;
const house = useHouseStore.setState;
const confirm = { house: 3, offer: { kind: 'settle', price: 0, missing: 0 } } as const;
const settings = (settingsOpen: boolean) => useSessionStore.setState({ settingsOpen });

beforeEach(() => {
  useProgressStore.setState({
    progress: { ...createProgress('p1', '고양이집사', 'female', 1), bugeo: 2 },
  });
  useSandboxHud.setState({ action: null, scene: 'ready' });
  useRoomStore.setState({ status: 'connected' });
  net = fakeHandle();
  useHouseStore.setState(EMPTY_HOUSE, true);
  travel.mockClear();
  flyCoins.mockClear();
  unbind = bindCatFlow(net.handle, travel);
});
afterEach(() => {
  unbind();
  vi.useRealTimers();
});

describe('씅질이 흐름 저장소', () => {
  const open = () => useCatStore.getState().menuOpen;
  const CALL = { ...EMPTY_STATUS, canCallCat: true };

  test('씅질이 버튼이 메뉴를 열고, 씅질이가 멀어지거나 요구하거나 쫓아와도 닫히지 않는다', () => {
    pressCatButton();
    expect(open()).toBe(false);
    setSceneStatus(CALL);
    pressCatButton();
    expect(open()).toBe(true);
    for (const patch of [{ nearCat: true }, {}, { demandedMe: true }, { chased: true }]) {
      setSceneStatus({ ...EMPTY_STATUS, ...patch });
      expect(open()).toBe(true);
    }
  });

  test('메뉴는 고르거나 씅질이를 배웅하거나 방을 옮기면 닫힌다', () => {
    const reopen = () => {
      setSceneStatus(CALL);
      pressCatButton();
      expect(open()).toBe(true);
    };
    reopen();
    chooseInteraction({ id: 'pat', kind: 'interact' });
    expect(open()).toBe(false);
    // 씅질이가 오는 동안에는 다시 열리지 않는다
    pressCatButton();
    expect(open()).toBe(false);
    net.emit('interactResult', { interaction: 'pat', ok: false, reason: 'busy' });
    reopen();
    net.fire('catHere', false);
    expect(open()).toBe(false);
    reopen();
    unbind();
    unbind = bindCatFlow(net.handle, travel);
    expect(open()).toBe(false);
  });

  test('씅질이를 기다리다 끊기면 답을 더 기다리지 않는다', () => {
    chooseInteraction({ id: 'pat', kind: 'interact' });
    net.fire('status', 'reconnecting');
    expect(useCatStore.getState().pending).toBeNull();
  });

  test('앉기 버튼: 바닥에 앉고, 앉아 있으면 일어나고, 앉을 수 없는 때는 보내지 않는다', () => {
    pressSit();
    expect(net.sent).toEqual([]);
    setSceneStatus({ ...EMPTY_STATUS, canSit: true });
    pressSit();
    setSceneStatus({ ...EMPTY_STATUS, seated: true });
    pressSit();
    expect(net.sent).toEqual([
      ['seat', { seat: GROUND_SEAT }],
      ['seat', { seat: null }],
    ]);
  });

  test('입구 버튼은 미니게임을 시작한다', () => {
    const start = vi
      .spyOn(useSessionStore.getState(), 'startMinigame')
      .mockImplementation(() => undefined);
    useSessionStore.setState({ startMinigame: start });
    setSceneStatus({ ...EMPTY_STATUS, entrance: 'flee366' });
    pressSandboxAction();
    expect(start).toHaveBeenCalledWith('flee366');
  });

  test('북어 드리기: 보내고 답을 기다리는 동안 막힘 → ok면 북어 -1·팡팡 UI → 결과를 한 번 보낸다', () => {
    chooseInteraction({ id: 'giveBugeo', kind: 'interact' });
    expect(net.sent).toEqual([['interact', { interaction: 'giveBugeo' }]]);
    expect(useCatStore.getState().pending).toBe('giveBugeo');
    chooseInteraction({ id: 'pat', kind: 'interact' });
    expect(net.sent).toHaveLength(1);

    net.emit('interactResult', { interaction: 'giveBugeo', ok: true });
    expect(useProgressStore.getState().progress?.bugeo).toBe(1);
    expect(useCatStore.getState().pending).toBeNull();
    expect(useCatStore.getState().patMash?.reason).toBe('bugeo');

    net.emit('affinityGrant', { source: 'giveBugeo' });
    expect(useProgressStore.getState().progress?.affinityPoints).toBe(4);
    expect(useCatStore.getState().gain?.amount).toBe(4);

    finishPatMash({ taps: 10, windowMs: 2000 }, true);
    expect(net.sent.at(-1)).toEqual(['patResult', { taps: 10, windowMs: 2000 }]);
    expect(useCatStore.getState().patMash).toBeNull();
    finishPatMash({ taps: 10, windowMs: 2000 }, true);
    expect(net.sent.filter(([t]) => t === 'patResult')).toHaveLength(1);
  });

  test('거부되면 북어는 그대로이고 이유를 알린다', () => {
    chooseInteraction({ id: 'giveBugeo', kind: 'interact' });
    net.emit('interactResult', { interaction: 'giveBugeo', ok: false, reason: 'distance' });
    expect(useProgressStore.getState().progress?.bugeo).toBe(2);
    expect(takeCatToasts().map((t) => t.text)).toEqual(['조금 더 가까이 가 보자']);
    expect(takeCatToasts()).toEqual([]);
  });

  test('독점은 requestExclusive, 내 독점은 endExclusive', () => {
    chooseInteraction({ id: 'walk', kind: 'request' });
    expect(net.sent.at(-1)).toEqual(['requestExclusive', { kind: 'walk' }]);
    net.emit('interactResult', { interaction: 'walk', ok: false, reason: 'busy' });
    chooseInteraction({ id: 'walk', kind: 'end' });
    expect(net.sent.at(-1)).toEqual(['endExclusive', {}]);
  });

  test('추격: 배너 시각 → 북어 → 팡팡 UI(chase), 실패하면 버튼이 "궁디팡팡!"으로 남고, 풀리면 정리', () => {
    setSceneStatus({ ...EMPTY_STATUS, nearCat: true, chased: true });
    expect(useCatStore.getState().chasedSince).not.toBeNull();
    expect(useCatStore.getState().catAction).toMatchObject({ kind: 'giveBugeo' });
    pressCatButton();
    expect(net.sent.at(-1)).toEqual(['interact', { interaction: 'giveBugeo' }]);
    net.emit('interactResult', { interaction: 'giveBugeo', ok: true });
    expect(useCatStore.getState().patMash?.reason).toBe('chase');
    // 쫓기는 동안의 grant는 반영하지 않는다
    net.emit('affinityGrant', { source: 'giveBugeo' });
    expect(useProgressStore.getState().progress?.affinityPoints).toBe(0);

    finishPatMash({ taps: 7, windowMs: 3000 }, false);
    expect(useCatStore.getState().catAction).toMatchObject({
      kind: 'patMash',
      label: '궁디팡팡!',
    });
    pressCatButton();
    expect(useCatStore.getState().patMash?.reason).toBe('chase');
    finishPatMash({ taps: 10, windowMs: 2500 }, true);

    net.emit('catEvent', { type: 'chaseEnd', playerId: 'me', reason: 'released' });
    net.emit('toast', { kind: 'chaseReleased', params: {} });
    setSceneStatus({ ...EMPTY_STATUS, nearCat: true });
    expect(useCatStore.getState().chasedSince).toBeNull();
    expect(useCatStore.getState().chasePatReady).toBe(false);
    expect(takeCatToasts().map((t) => t.text)).toContain('이장님이 만족하셨다');
  });

  test('북어가 없으면 씅코인으로 하나 사서 드리고, 답을 기다리는 중에는 더 사지 않는다', () => {
    useProgressStore.getState().update((p) => ({ ...p, bugeo: 0, coin: 2 }));
    setSceneStatus({ ...EMPTY_STATUS, nearCat: true, demandedMe: true });
    expect(useCatStore.getState().catAction).toMatchObject({ label: '북어 사서 드리기' });
    pressCatButton();
    pressCatButton();
    expect(useProgressStore.getState().progress).toMatchObject({ bugeo: 1, coin: 1 });
    expect(net.sent).toEqual([['interact', { interaction: 'giveBugeo' }]]);
    net.emit('interactResult', { interaction: 'giveBugeo', ok: true });
    expect(useProgressStore.getState().progress).toMatchObject({ bugeo: 0, coin: 1 });
  });

  test('메뉴에서 드려도 북어가 없으면 하나 사고, 거절되면 산 북어는 남는다', () => {
    useProgressStore.getState().update((p) => ({ ...p, bugeo: 0, coin: 2 }));
    chooseInteraction({ id: 'giveBugeo', kind: 'interact' });
    expect(net.sent).toEqual([['interact', { interaction: 'giveBugeo' }]]);
    net.emit('interactResult', { interaction: 'giveBugeo', ok: false, reason: 'distance' });
    expect(useProgressStore.getState().progress).toMatchObject({ bugeo: 1, coin: 1 });
  });

  test('단계가 오르면 새 단계와 새로 열린 상호작용을 알린다', () => {
    useProgressStore.getState().update((p) => ({ ...p, affinityPoints: 38 }));
    net.emit('affinityGrant', { source: 'pat' });
    expect(useCatStore.getState().levelUp).toMatchObject({ level: 2, name: '츄르 셔틀', coin: 2 });
    // 보너스는 같은 진행 갱신 안에서 한 번만(처음 씅코인 3개 + 2)
    expect(useProgressStore.getState().progress?.coin).toBe(5);
    net.emit('affinityGrant', { source: 'petHead' });
    expect(useProgressStore.getState().progress?.coin).toBe(5);
  });

  test('물리면 자국을 기록하고 북어는 그대로', () => {
    net.emit('catEvent', { type: 'bite', playerId: 'me', part: 'neck' });
    expect(useProgressStore.getState().progress).toMatchObject({ biteMarks: ['neck'], bugeo: 2 });
  });

  test('포털 앞 버튼은 그 맵으로 이동을 부르고, 연출 중에는 아무것도 안 한다', () => {
    setSceneStatus({ ...EMPTY_STATUS, portal: 'dong101' });
    useSandboxHud.setState({ reveal: { phase: 'title', canSkip: true } });
    pressSandboxAction();
    expect(travel).not.toHaveBeenCalled();
    useSandboxHud.setState({ reveal: null });
    pressSandboxAction();
    expect(travel).toHaveBeenCalledWith('dong101');
  });

  test('꾸미는 동안에는 행동 버튼도 씅질이 버튼도 없다', () => {
    setSceneStatus({ ...CALL, portal: 'parkseung' });
    useHomeStore.setState({ editing: true });
    expect(useSandboxHud.getState().action).toBeNull();
    expect(useCatStore.getState().catAction).toBeNull();
    useHomeStore.setState({ editing: false });
    expect(useCatStore.getState().catAction).toMatchObject({ kind: 'menu' });
    expect(useSandboxHud.getState().action).toMatchObject({ kind: 'portal' });
  });

  test('집 앞에 가만히 서 있어도 씅코인·가진 것·이웃이 바뀌면 버튼이 바뀐다', () => {
    const label = () => {
      const action = useSandboxHud.getState().action;
      return action && `${action.label}|${action.hint ?? ''}`;
    };
    const update = useProgressStore.getState().update;
    house({ homeId: 'me' });
    setSceneStatus({ ...EMPTY_STATUS, house: 3 });
    expect(label()).toBe('이 집 사기 · 100|씅코인 97개가 더 필요해요');
    update((p) => ({ ...p, coin: 100 }));
    expect(label()).toBe('이 집 사기 · 100|');
    update((p) => ({ ...p, ownedItems: [...p.ownedItems, HOUSE_ITEM_ID] }));
    expect(label()).toBe('이 집으로 정하기|');
    house({ residents: [{ homeId: 'b', house: 3, nickname: '츄르셔틀', visitors: 0 }] });
    expect(label()).toBe('츄르셔틀네 놀러 가기|');
    house({ residents: [], claiming: 3 });
    expect(useSandboxHud.getState().action?.disabled).toBe(true);
  });

  test('집 앞 버튼은 확인 창을 열고, 문 앞을 떠나거나 쫓기기 시작하면 창이 닫힌다', () => {
    house({ homeId: 'me' });
    useProgressStore.getState().update((p) => ({ ...p, coin: 100 }));
    const front = { ...EMPTY_STATUS, house: 3 };
    for (const away of [
      { ...front, chased: true },
      { ...front, demandedMe: true },
      { ...EMPTY_STATUS, house: 4 },
      EMPTY_STATUS,
    ]) {
      setSceneStatus(front);
      pressSandboxAction();
      expect(useHouseStore.getState().confirm).toMatchObject({ house: 3, offer: { kind: 'buy' } });
      setSceneStatus(away);
      expect(useHouseStore.getState().confirm).toBeNull();
    }
    setSceneStatus(front);
    house({ listed: 3 });
    setSceneStatus({ ...front, chased: true });
    expect(useHouseStore.getState().listed).toBeNull();
  });

  test('떠 있는 버튼: 누르면 앉기를 보내고, 방을 나가면 비운다', () => {
    const at = { x: 0, y: 0, z: 0 };
    setFloats([
      { key: 'prop:1', kind: 'sit', target: 'prop:1:0', ...at },
      { key: 'prop:2', kind: 'swing', target: 'prop:2:1', ...at },
    ]);
    expect(useSandboxHud.getState().floats.map((f) => f.label)).toEqual(['앉기', '그네 타기']);
    pressFloat('prop:2');
    expect(net.sent).toEqual([['seat', { seat: 'prop:2:1' }]]);
    unbind();
    expect(useSandboxHud.getState().floats).toEqual([]);
  });

  test.each<[string, () => void, () => void]>([
    ['메뉴', () => hud({ menuOpen: true }), () => hud({ menuOpen: false })],
    ['마을 패널', () => hud({ villageOpen: true }), () => hud({ villageOpen: false })],
    ['가구점', () => home({ shopOpen: true }), () => home({ shopOpen: false })],
    ['집 목록', () => house({ listed: 3 }), () => house({ listed: null })],
    ['집 확인 창', () => house({ confirm }), () => house({ confirm: null })],
    ['설정', () => settings(true), () => settings(false)],
  ])('%s에 덮인 동안 E키는 떠 있는 버튼도 큰 버튼도 누르지 않는다', (_name, open, close) => {
    setFloats([{ key: 'prop:1', kind: 'sit', target: 'prop:1:0', x: 0, y: 0, z: 0 }]);
    open();
    pressActKey();
    pressFloat('prop:1');
    setSceneStatus({ ...EMPTY_STATUS, portal: 'dong101' });
    pressActKey();
    expect(net.sent).toEqual([]);
    expect(travel).not.toHaveBeenCalled();
    close();
    pressActKey();
    expect(travel).toHaveBeenCalledWith('dong101');
    setSceneStatus(EMPTY_STATUS);
    pressActKey();
    expect(net.sent).toEqual([['seat', { seat: 'prop:1:0' }]]);
  });

  test('끊긴 동안은 떠 있는 버튼만 받지 않는다', () => {
    setFloats([{ key: 'prop:1', kind: 'sit', target: 'prop:1:0', x: 0, y: 0, z: 0 }]);
    useRoomStore.setState({ status: 'reconnecting' });
    pressActKey();
    useRoomStore.setState({ status: 'connected' });
    expect(net.sent).toEqual([]);
    setSceneStatus({ ...EMPTY_STATUS, portal: 'dong101' });
    pressActKey();
    expect(travel).toHaveBeenCalledWith('dong101');
  });

  test('E키: 북어, 큰 버튼, 곁의 씅질이, 가까운 물건, 떨어진 씅질이 순으로 누르고, 열린 메뉴는 닫는다', () => {
    const sit = ['seat', { seat: 'prop:1:0' }];
    setFloats([{ key: 'prop:1', kind: 'sit', target: 'prop:1:0', x: 0, y: 0, z: 0 }]);
    setSceneStatus({ ...CALL, nearCat: true });
    pressActKey();
    expect(open()).toBe(true);
    pressActKey();
    expect(open()).toBe(false);
    expect(net.sent).toEqual([]);
    // 3m 밖에서는 손 닿는 물건이 먼저다
    setSceneStatus(CALL);
    pressActKey();
    expect(net.sent).toEqual([sit]);
    setFloats([]);
    pressActKey();
    expect(open()).toBe(true);
    pressActKey();
    setSceneStatus({ ...CALL, nearCat: true, portal: 'dong101' });
    pressActKey();
    expect(travel).toHaveBeenCalledTimes(1);
    setSceneStatus({ ...CALL, nearCat: true, portal: 'dong101', demandedMe: true });
    pressActKey();
    // 답을 기다리는 동안 한 번 더 눌러도 포털로 새지 않는다
    pressActKey();
    expect(travel).toHaveBeenCalledTimes(1);
    expect(net.sent).toEqual([sit, ['interact', { interaction: 'giveBugeo' }]]);
  });

  test('북어도 씅코인도 없이 요구받으면 E키는 석상의 씅코인 받기로 넘어간다', () => {
    useProgressStore.getState().update((p) => ({ ...p, bugeo: 0, coin: 0 }));
    setSceneStatus({ ...EMPTY_STATUS, nearCat: true, demandedMe: true, statue: true });
    expect(useCatStore.getState().catAction).toMatchObject({ disabled: true });
    pressActKey();
    expect(useProgressStore.getState().progress?.coin).toBe(5);
    expect(useCatStore.getState().catAction).toMatchObject({ disabled: false });
  });

  test('요구받는 중에 연 집 확인 창은 주변 상태가 바뀌어도 남는다', () => {
    house({ homeId: 'me' });
    useProgressStore.getState().update((p) => ({ ...p, coin: 100 }));
    const front = { ...EMPTY_STATUS, house: 3, demandedMe: true };
    setSceneStatus(front);
    pressSandboxAction();
    setSceneStatus({ ...front, nearCat: true });
    expect(useHouseStore.getState().confirm).not.toBeNull();
  });

  test('석상: 연타해도 하루 한 번만 +5, 곁에 선 채 서울 자정이 지나면 다시 받는다', () => {
    vi.useFakeTimers();
    // 서울 2026-12-23 23:59:30
    vi.setSystemTime(new Date('2026-12-23T14:59:30Z'));
    unbind();
    unbind = bindCatFlow(net.handle, travel);
    setSceneStatus({ ...EMPTY_STATUS, statue: true });
    expect(useSandboxHud.getState().action).toMatchObject({ kind: 'statue', disabled: false });
    pressSandboxAction();
    pressSandboxAction();
    expect(useProgressStore.getState().progress).toMatchObject({
      coin: 8,
      statueDay: '2026-12-23',
    });
    expect(takeCatToasts().map((t) => t.text)).toEqual(['이장님 석상이 씅코인을 주셨다! (+5)']);
    expect(useSandboxHud.getState().action).toMatchObject({
      disabled: true,
      hint: '내일 또 받을 수 있어요',
    });

    vi.advanceTimersByTime(31_000);
    expect(useSandboxHud.getState().action).toMatchObject({ kind: 'statue', disabled: false });
    pressSandboxAction();
    expect(useProgressStore.getState().progress).toMatchObject({
      coin: 13,
      statueDay: '2026-12-24',
    });
  });

  test.each([
    ['박승마을, 오늘 아직 안 받음', 'parkseung', '', '북어가 없어요… 석상에서 씅코인을 받아 사자'],
    [
      '박승마을, 오늘 이미 받음',
      'parkseung',
      '2999-01-01',
      '북어가 없어요… 메뉴 → 옷장 → 간식에서 사거나 60초 버티자',
    ],
    ['101동(석상 없음)', 'dong101', '', '북어가 없어요… 메뉴 → 옷장 → 간식에서 사거나 60초 버티자'],
  ] as const)('북어 없이 쫓길 때 안내: %s', (_name, map, statueDay, hint) => {
    unbind();
    unbind = bindCatFlow({ ...net.handle, map }, travel);
    useProgressStore.getState().update((p) => ({ ...p, bugeo: 0, coin: 0, statueDay }));
    setSceneStatus({ ...EMPTY_STATUS, nearCat: true, chased: true });
    expect(useCatStore.getState().catAction).toMatchObject({ kind: 'giveBugeo', hint });
    expect(useCatStore.getState().statueReady).toBe(hint.includes('석상'));
  });

  test('석상: 다른 기기에서 받은 날이 들어오면 버튼이 막힌다', () => {
    setSceneStatus({ ...EMPTY_STATUS, statue: true });
    useProgressStore.getState().update((p) => ({ ...p, statueDay: '2999-01-01' }));
    expect(useSandboxHud.getState().action).toMatchObject({ kind: 'statue', disabled: true });
  });

  test('코인 연출은 석상과 단계 상승 보너스에서만 부른다', () => {
    // 구매·백업 흡수처럼 잔액만 바뀌는 일
    useProgressStore.getState().update((p) => ({ ...p, coin: 120 }));
    useProgressStore
      .getState()
      .update((p) => ({ ...p, coin: 20, ownedItems: [...p.ownedItems, HOUSE_ITEM_ID] }));
    net.emit('affinityGrant', { source: 'pat' });
    expect(flyCoins).not.toHaveBeenCalled();

    setSceneStatus({ ...EMPTY_STATUS, statue: true });
    pressSandboxAction();
    pressSandboxAction();
    expect(flyCoins.mock.calls).toEqual([['action', 5]]);

    flyCoins.mockClear();
    useProgressStore.getState().update((p) => ({ ...p, affinityPoints: 38 }));
    net.emit('affinityGrant', { source: 'petHead' });
    expect(flyCoins.mock.calls).toEqual([['card', 2]]);
  });
});
