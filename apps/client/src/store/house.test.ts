import {
  createProgress,
  HOUSE_ITEM_ID,
  MAPS,
  type HouseResident,
  type PlayerProgress,
  type ServerMessages,
} from '@psv/shared';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { RoomHandle } from '@/net/room';
import { scheduleBackup } from '@/persistence/backupSync';
import { loadProgress } from '@/persistence/localProgress';
import {
  askClaim,
  bindHouse,
  confirmClaim,
  houseActionAt,
  pressHouse,
  useHouseStore,
} from './house';
import { useProgressStore } from './progress';

vi.mock('@/persistence/backupSync', () => ({
  scheduleBackup: vi.fn(),
  cancelPendingBackup: vi.fn(),
  onBackupSaved: vi.fn(() => () => undefined),
  installBackupOnHide: vi.fn(() => () => undefined),
}));

const ME = 'me';
const live = (homeId: string, house: number): HouseResident => ({
  homeId,
  house,
  nickname: `${homeId}님`,
  visitors: 0,
});
const full = MAPS.parkseung.houses.map((_, i) => live(`n${i}`, i));

type Cb = (value: never) => void;

function connect() {
  const listeners = new Map<string, Cb>();
  const sent: unknown[] = [];
  const handle = {
    status: 'connected',
    send: (type: string, payload: unknown) => sent.push([type, payload]),
    on: (name: string, cb: Cb) => (listeners.set(name, cb), () => listeners.delete(name)),
    onEvent: (name: string, cb: Cb) => (listeners.set(name, cb), () => listeners.delete(name)),
    onStatus: (cb: Cb) => (listeners.set('status', cb), () => listeners.delete('status')),
  };
  const notices: string[] = [];
  const unbind = bindHouse(handle as unknown as RoomHandle, (text) => notices.push(text));
  const emit = (name: string, value: unknown) => listeners.get(name)?.(value as never);
  emit('myHomeId', ME);
  return {
    sent,
    notices,
    unbind,
    residents: (list: HouseResident[]) => emit('residents', list),
    answer: (result: ServerMessages['claimResult']) => emit('claimResult', result),
    status: (status: RoomHandle['status']) => {
      handle.status = status;
      emit('status', status);
    },
  };
}

let room: ReturnType<typeof connect>;
const progress = () => useProgressStore.getState().progress!;
const setProgress = (patch: Partial<PlayerProgress>) =>
  useProgressStore.getState().update((p) => ({ ...p, ...patch }));
const own = () => setProgress({ ownedItems: [...progress().ownedItems, HOUSE_ITEM_ID] });
/** 문 앞에서 눌러 확인까지 */
const claim = (house: number) => {
  pressHouse(house);
  confirmClaim();
};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  useProgressStore.setState({
    progress: { ...createProgress('p-1', '나', 'female', 1), coin: 130 },
  });
  room = connect();
});
afterEach(() => {
  room.unbind();
  vi.useRealTimers();
});

describe('집 사기', () => {
  test('자리를 잡았다는 답이 와야 100을 내고, 바로 저장하고 백업을 예약한다', () => {
    pressHouse(3);
    expect(useHouseStore.getState().confirm).toMatchObject({ offer: { kind: 'buy', price: 100 } });
    expect(room.sent).toEqual([]);
    confirmClaim();
    expect(room.sent).toEqual([['claimHouse', { house: 3 }]]);
    expect(useHouseStore.getState()).toMatchObject({ confirm: null, claiming: 3 });
    room.residents([live(ME, 3)]);
    expect(progress().coin).toBe(130);
    vi.mocked(scheduleBackup).mockClear();
    // 기다리는 동안 번 씅코인도 그대로 남는다
    setProgress({ coin: 140 });

    room.answer({ house: 3, ok: true });
    expect(progress().coin).toBe(40);
    expect(progress().ownedItems).toContain(HOUSE_ITEM_ID);
    expect(loadProgress()).toMatchObject({ coin: 40, ownedItems: progress().ownedItems });
    expect(scheduleBackup).toHaveBeenCalled();
    expect(useHouseStore.getState().claiming).toBeNull();
    expect(room.notices).toEqual(['집을 샀어요! 문패를 걸었어요']);
    expect(houseActionAt(3)).toEqual({ kind: 'enter' });

    // 같은 답이 또 와도 다시 내지 않고 조용하다
    room.answer({ house: 3, ok: true });
    expect(progress().coin).toBe(40);
    expect(room.notices).toHaveLength(1);
  });

  test('답을 기다리는 동안에는 다시 신청할 수 없다', () => {
    claim(3);
    claim(3);
    claim(4);
    expect(room.sent).toHaveLength(1);
  });

  test.each([
    ['TAKEN', /먼저 골랐어요/],
    ['REJECTED', /다시 눌러 주세요/],
  ] as const)('%s면 씅코인은 그대로이고 이유를 알린 뒤 다시 고를 수 있다', (reason, text) => {
    claim(3);
    room.answer({ house: 3, ok: false, reason });
    expect(progress().coin).toBe(130);
    expect(progress().ownedItems).not.toContain(HOUSE_ITEM_ID);
    expect(room.notices).toEqual([expect.stringMatching(text)]);
    claim(4);
    expect(room.sent).toHaveLength(2);
  });

  test('답이 없으면 풀어 주고, 그 뒤 늦게 온 답도 반영한다', () => {
    claim(3);
    vi.advanceTimersByTime(6000);
    expect(useHouseStore.getState().claiming).toBeNull();
    expect(progress().coin).toBe(130);
    expect(room.notices).toEqual([expect.stringMatching(/답을 받지 못했어요/)]);
    room.answer({ house: 3, ok: true });
    expect(progress().coin).toBe(30);
    expect(room.notices.at(-1)).toBe('집을 샀어요! 문패를 걸었어요');
  });

  test('시간 제한 뒤 다시 누르는 사이 첫 신청의 답이 오면 산 것만 알리고 창을 닫는다', () => {
    claim(3);
    vi.advanceTimersByTime(6001);
    pressHouse(3);
    room.residents([live(ME, 3)]);
    room.answer({ house: 3, ok: true });
    expect(useHouseStore.getState().confirm).toBeNull();
    expect(progress().coin).toBe(30);
    expect(room.notices.slice(1)).toEqual(['집을 샀어요! 문패를 걸었어요']);
  });

  test('답을 못 받고 끊긴 뒤 다시 들어오면 내 자리에서 다시 사고, 100만 빠진다', () => {
    claim(3);
    room.status('reconnecting');
    expect(useHouseStore.getState().claiming).toBeNull();
    // 끊긴 동안에는 신청이 나가지 않는다
    claim(3);
    expect(room.sent).toHaveLength(1);
    room.unbind();

    room = connect();
    room.residents([live(ME, 3)]);
    expect(progress().coin).toBe(130);
    expect(houseActionAt(3)).toEqual({ kind: 'buy', missing: 0 });
    claim(3);
    room.answer({ house: 3, ok: true });
    expect(progress().coin).toBe(30);
    claim(3);
    expect(room.sent).toHaveLength(1);
    expect(progress().coin).toBe(30);
  });
});

describe('산 사람', () => {
  test('정하기·이사는 무료이고 저마다 알린다', () => {
    own();
    claim(3);
    room.residents([live(ME, 3)]);
    room.answer({ house: 3, ok: true });
    claim(5);
    room.residents([live(ME, 5)]);
    room.answer({ house: 5, ok: true });
    expect(room.sent).toEqual([
      ['claimHouse', { house: 3 }],
      ['claimHouse', { house: 5 }],
    ]);
    expect(progress().coin).toBe(130);
    expect(room.notices).toEqual([
      '이 집으로 정했어요. 문패를 걸었어요',
      '이사했어요! 가구도 그대로 옮겨 왔어요',
    ]);
  });

  test('찬 집은 목록에서 같이 살기를 확인하고 들어간다', () => {
    own();
    room.residents(full);
    pressHouse(3);
    expect(useHouseStore.getState()).toMatchObject({ listed: 3, confirm: null });
    askClaim(3);
    expect(useHouseStore.getState()).toMatchObject({
      listed: null,
      confirm: { offer: { kind: 'join', price: 0 } },
    });
    confirmClaim();
    room.answer({ house: 3, ok: true });
    expect(room.notices).toEqual(['이웃과 문패를 나란히 걸었어요. 이제 같이 살아요']);
    expect(progress().coin).toBe(130);
  });
});

describe('같이 살기의 답이 늦을 때', () => {
  test.each([
    ['산 사람, 주민 갱신이 먼저', true, 'residents'],
    ['산 사람, 답이 먼저', true, 'answer'],
    ['처음 사는 사람, 주민 갱신이 먼저', false, 'residents'],
    ['처음 사는 사람, 답이 먼저', false, 'answer'],
  ] as const)('%s: 다시 연 확인 창은 닫고, 빼앗겼다고 알리지 않는다', (_name, owner, first) => {
    if (owner) own();
    room.residents(full);
    pressHouse(3);
    askClaim(3);
    confirmClaim();
    vi.advanceTimersByTime(6001);
    pressHouse(3);
    askClaim(3);
    expect(useHouseStore.getState().confirm).toMatchObject({ offer: { kind: 'join' } });

    const update = () => room.residents([...full, live(ME, 3)]);
    const answer = () => room.answer({ house: 3, ok: true });
    for (const step of first === 'residents' ? [update, answer] : [answer, update]) step();

    expect(useHouseStore.getState().confirm).toBeNull();
    expect(progress().coin).toBe(owner ? 130 : 30);
    expect(room.notices.slice(1)).toEqual([
      owner
        ? '이웃과 문패를 나란히 걸었어요. 이제 같이 살아요'
        : '집을 샀어요! 이웃과 문패를 나란히 걸었어요',
    ]);
  });
});

describe('목록을 보는 동안', () => {
  test('주민이 줄어 고를 것이 없어지면 닫고, 고를 것이 남으면 그대로 둔다', () => {
    own();
    room.residents([...full, live('b', 3), live('c', 3)]);
    pressHouse(3);
    room.residents([...full, live('b', 3)]);
    expect(useHouseStore.getState().listed).toBe(3);
    // 다른 집이 비면 같이 살 수 없어 이웃 한 명만 남는다
    room.residents(full.slice(0, 5));
    expect(useHouseStore.getState().listed).toBeNull();
  });
});

describe('확인 창을 보는 동안', () => {
  test('다른 이웃이 먼저 잡으면 닫고 알린다', () => {
    pressHouse(3);
    room.residents([live('b', 3)]);
    expect(useHouseStore.getState().confirm).toBeNull();
    expect(room.notices).toEqual([expect.stringMatching(/먼저 골랐어요/)]);
  });

  test('다른 집이 바뀌는 것은 상관없고, 씅코인이 모자라지면 닫는다', () => {
    pressHouse(3);
    room.residents([live('b', 4)]);
    expect(useHouseStore.getState().confirm).not.toBeNull();
    setProgress({ coin: 99 });
    expect(useHouseStore.getState().confirm).toBeNull();
    pressHouse(3);
    expect(useHouseStore.getState().confirm).toBeNull();
  });
});
