import { createProgress, type ServerMessages } from '@psv/shared';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { RoomHandle } from '@/net/room';
import {
  bindCatFlow,
  chooseInteraction,
  finishPatMash,
  pickGroundBugeo,
  pressSandboxAction,
  setSceneStatus,
  takeCatToasts,
  useCatStore,
} from './cat';
import { EMPTY_STATUS } from './catFlow';
import { useSandboxHud } from './hud';
import { useProgressStore } from './progress';
import { useSessionStore } from './session';

vi.mock('@/audio/audio', () => ({ purr: vi.fn() }));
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
  const handle = {
    sessionId: 'me',
    state: {
      players: new Map([
        ['me', { nickname: '고양이집사' }],
        ['b', { nickname: '츄르셔틀' }],
      ]),
    },
    send: (type: string, payload: unknown) => sent.push([type, payload]),
    onEvent: (type: string, cb: Listener) => {
      const set = listeners.get(type) ?? new Set();
      set.add(cb);
      listeners.set(type, set);
      return () => set.delete(cb);
    },
  } as unknown as RoomHandle;
  const emit = <K extends keyof ServerMessages>(type: K, payload: ServerMessages[K]) => {
    for (const cb of listeners.get(type) ?? []) (cb as (p: ServerMessages[K]) => void)(payload);
  };
  return { handle, sent, emit };
}

let net: ReturnType<typeof fakeHandle>;
const travel = vi.fn();
let unbind: () => void;

beforeEach(() => {
  useProgressStore.setState({
    progress: { ...createProgress('p1', '고양이집사', 'female', 1), bugeo: 2 },
  });
  useSandboxHud.setState({ action: null });
  net = fakeHandle();
  travel.mockClear();
  unbind = bindCatFlow(net.handle, travel);
});
afterEach(() => unbind());

describe('씅질이 흐름 저장소', () => {
  test('씅질이 곁이면 행동 버튼이 "씅질이", 누르면 메뉴가 열린다', () => {
    setSceneStatus({ ...EMPTY_STATUS, nearCat: true, entrance: 'patChallenge' });
    expect(useSandboxHud.getState().action).toMatchObject({ kind: 'catMenu', label: '씅질이' });
    pressSandboxAction();
    expect(useCatStore.getState().menuOpen).toBe(true);
    // 멀어지면 메뉴가 닫히고 입구 버튼으로 돌아간다
    setSceneStatus({ ...EMPTY_STATUS, entrance: 'patChallenge' });
    expect(useCatStore.getState().menuOpen).toBe(false);
    expect(useSandboxHud.getState().action?.kind).toBe('minigame');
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
    expect(useSandboxHud.getState().action).toMatchObject({ kind: 'giveBugeo' });
    pressSandboxAction();
    expect(net.sent.at(-1)).toEqual(['interact', { interaction: 'giveBugeo' }]);
    net.emit('interactResult', { interaction: 'giveBugeo', ok: true });
    expect(useCatStore.getState().patMash?.reason).toBe('chase');
    // 쫓기는 동안의 grant는 반영하지 않는다
    net.emit('affinityGrant', { source: 'giveBugeo' });
    expect(useProgressStore.getState().progress?.affinityPoints).toBe(0);

    finishPatMash({ taps: 7, windowMs: 3000 }, false);
    expect(useSandboxHud.getState().action).toMatchObject({ kind: 'patMash', label: '궁디팡팡!' });
    pressSandboxAction();
    expect(useCatStore.getState().patMash?.reason).toBe('chase');
    finishPatMash({ taps: 10, windowMs: 2500 }, true);

    net.emit('catEvent', { type: 'chaseEnd', playerId: 'me', reason: 'released' });
    net.emit('toast', { kind: 'chaseReleased', params: {} });
    setSceneStatus({ ...EMPTY_STATUS, nearCat: true });
    expect(useCatStore.getState().chasedSince).toBeNull();
    expect(useCatStore.getState().chasePatReady).toBe(false);
    expect(takeCatToasts().map((t) => t.text)).toContain('이장님이 만족하셨다');
  });

  test('단계가 오르면 새 단계와 새로 열린 상호작용을 알린다', () => {
    useProgressStore.getState().update((p) => ({ ...p, affinityPoints: 38 }));
    net.emit('affinityGrant', { source: 'pat' });
    expect(useCatStore.getState().levelUp).toMatchObject({ level: 2, name: '츄르 셔틀', bugeo: 2 });
    // 보너스는 같은 진행 갱신 안에서 한 번만(처음 북어 2개 + 2)
    expect(useProgressStore.getState().progress?.bugeo).toBe(4);
    net.emit('affinityGrant', { source: 'petHead' });
    expect(useProgressStore.getState().progress?.bugeo).toBe(4);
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

  test('땅의 북어를 주우면 +1', () => {
    pickGroundBugeo(1);
    expect(useProgressStore.getState().progress?.bugeo).toBe(3);
    expect(takeCatToasts().map((t) => t.text)).toEqual(['북어를 주웠다! (+1)']);
  });
});
