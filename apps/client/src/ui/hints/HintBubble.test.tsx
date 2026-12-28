import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useCatStore } from '@/store/cat';
import { EMPTY_STATUS, type SceneStatus } from '@/store/catFlow';
import { useHomeStore } from '@/store/home';
import { useSandboxHud } from '@/store/hud';
import { usePrefsStore } from '@/store/prefs';
import { useRoomStore } from '@/store/room';
import { useSessionStore } from '@/store/session';
import { Settings } from '@/ui/screens/Settings';
import { HINT_MS, HINT_READ_MS, HintBubble } from './HintBubble';
import { HINTS } from './hints';

const textOf = (id: string) => HINTS.find((h) => h.id === id)?.text ?? '';
const shown = () => screen.queryByRole('status')?.textContent ?? null;
const seen = () => usePrefsStore.getState().seenHints;
const status = (patch: Partial<SceneStatus>) =>
  act(() => useCatStore.setState({ status: { ...EMPTY_STATUS, ...patch } }));
const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const tap = () => act(() => screen.getByRole('button').click());

const eventOpen = vi.hoisted(() => vi.fn(() => true));
vi.mock('@/platform/xmasEvent', () => ({ useXmasOpen: eventOpen, xmasOpen: eventOpen }));

describe('처음 안내 말풍선', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    usePrefsStore.setState({ seenHints: [] });
    useCatStore.setState({ status: EMPTY_STATUS, menuOpen: false, patMash: null, levelUp: null });
    useSandboxHud.setState({
      scene: 'ready',
      travel: null,
      menuOpen: false,
      chatOpen: false,
      villageOpen: false,
      floats: [],
    });
    useRoomStore.setState({ status: 'connected', kind: 'public', mapId: 'parkseung' });
    useHomeStore.setState({ room: null });
    useSessionStore.setState({ settingsOpen: false });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test('첫 입장 안내가 뜨고 누르면 닫히며, 다시 마운트해도 안 뜬다', () => {
    const { unmount } = render(<HintBubble />);
    expect(shown()).toBe(textOf('firstEnter'));
    expect(seen()).toEqual([]);
    tap();
    expect(shown()).toBeNull();
    expect(seen()).toEqual(['firstEnter']);
    expect(localStorage.getItem('psv.prefs.v1')).toContain('firstEnter');
    unmount();
    render(<HintBubble />);
    expect(shown()).toBeNull();
  });

  test('6초 뒤 저절로 닫히고, 그때 기다리던 다음 안내가 뜬다. 순간이 지나도 뜬 것은 남는다', () => {
    render(<HintBubble />);
    status({ nearCat: true });
    expect(shown()).toBe(textOf('firstEnter'));
    pass(HINT_MS);
    expect(shown()).toBe(textOf('nearCat'));
    status({});
    pass(HINT_MS - 1);
    expect(shown()).toBe(textOf('nearCat'));
    pass(1);
    expect(shown()).toBeNull();
    status({ nearCat: true });
    expect(shown()).toBeNull();
  });

  test('화면이 멈춘 동안은 보인 시간으로 치지 않는다', () => {
    const { unmount } = render(<HintBubble />);
    // 타이머가 돌지 못한 채 시계만 흐른다
    vi.setSystemTime(Date.now() + HINT_MS);
    pass(HINT_READ_MS / 2);
    expect(shown()).toBe(textOf('firstEnter'));
    unmount();
    expect(seen()).toEqual([]);
  });

  test('띄우기 전에 지나간 순간은 버리고, 다음에 그 순간이 오면 띄운다', () => {
    render(<HintBubble />);
    status({ statue: true });
    status({});
    pass(HINT_MS);
    expect(shown()).toBeNull();
    expect(seen()).toEqual(['firstEnter']);
    status({ statue: true });
    expect(shown()).toBe(textOf('statue'));
  });

  test('쫓김 안내는 떠 있는 안내를 밀어내고, 밀린 안내는 본 것으로 치지 않는다', () => {
    render(<HintBubble />);
    status({ chased: true });
    expect(shown()).toBe(textOf('firstChase'));
    tap();
    expect(seen()).toEqual(['firstChase']);
    expect(shown()).toBe(textOf('firstEnter'));
  });

  test('2초 넘게 보인 뒤 내려가면(멈춤·언마운트·밀려남) 본 것으로 남는다', () => {
    const { unmount } = render(<HintBubble />);
    pass(HINT_READ_MS);
    act(() => useCatStore.setState({ menuOpen: true }));
    expect(seen()).toEqual(['firstEnter']);
    act(() => useCatStore.setState({ menuOpen: false }));
    expect(shown()).toBeNull();

    status({ nearCat: true });
    pass(HINT_READ_MS);
    status({ chased: true });
    expect(seen()).toEqual(['firstEnter', 'nearCat']);

    pass(HINT_READ_MS);
    unmount();
    expect(seen()).toEqual(['firstEnter', 'nearCat', 'firstChase']);
  });

  test('앱이 뒤로 가 있는 동안은 내리고 시간이 흐르지 않는다', () => {
    const hide = (hidden: boolean) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
      act(() => void document.dispatchEvent(new Event('visibilitychange')));
    };
    render(<HintBubble />);
    pass(HINT_READ_MS - 1);
    hide(true);
    expect(shown()).toBeNull();
    pass(HINT_MS * 2);
    expect(seen()).toEqual([]);
    hide(false);
    expect(shown()).toBe(textOf('firstEnter'));
    Reflect.deleteProperty(document, 'hidden');
  });

  test('메뉴·패널·설정·연타·단계 상승·연결 끊김: 2초 전에 가려지면 다시 뜬다', () => {
    render(<HintBubble />);
    const blockers: [() => void, () => void][] = [
      [
        () => useSandboxHud.setState({ menuOpen: true }),
        () => useSandboxHud.setState({ menuOpen: false }),
      ],
      [
        () => useSandboxHud.setState({ villageOpen: true }),
        () => useSandboxHud.setState({ villageOpen: false }),
      ],
      [
        () => useCatStore.setState({ menuOpen: true }),
        () => useCatStore.setState({ menuOpen: false }),
      ],
      [
        () => useCatStore.setState({ patMash: { key: 1, reason: 'pat' } }),
        () => useCatStore.setState({ patMash: null }),
      ],
      [
        () =>
          useCatStore.setState({
            levelUp: { key: 1, level: 2, name: '캔따개', unlocked: [], coin: 0 },
          }),
        () => useCatStore.setState({ levelUp: null }),
      ],
      [
        () => useSessionStore.setState({ settingsOpen: true }),
        () => useSessionStore.setState({ settingsOpen: false }),
      ],
      [
        () => useRoomStore.setState({ status: 'reconnecting' }),
        () => useRoomStore.setState({ status: 'connected' }),
      ],
    ];
    for (const [block, unblock] of blockers) {
      pass(HINT_READ_MS - 1);
      act(block);
      expect(shown()).toBeNull();
      pass(HINT_MS * 2);
      act(unblock);
      expect(shown()).toBe(textOf('firstEnter'));
    }
    expect(seen()).toEqual([]);
  });

  test('친구 마을이면 첫 입장 다음에 마을 칩 안내, 석상·입구는 곁에서 뜬다', () => {
    useRoomStore.setState({ kind: 'friend' });
    render(<HintBubble />);
    tap();
    expect(shown()).toBe(textOf('friendVillage'));
    tap();
    expect(shown()).toBe(textOf('houseDoor'));
    tap();
    status({ entrance: 'flee366' });
    expect(shown()).toBe(textOf('minigameGate'));
  });

  test('크리스마스 마을에서는 눈싸움·눈사람을 알리고, 거기 없는 마을 칩·집 이야기는 하지 않는다', () => {
    useRoomStore.setState({ kind: 'friend', mapId: 'xmas' });
    render(<HintBubble />);
    tap();
    expect(shown()).toBe(textOf('snowFight'));
    tap();
    expect(shown()).toBe(textOf('snowAim'));
    tap();
    expect(shown()).toBe(textOf('snowman'));
    tap();
    expect(shown()).toBeNull();
  });

  test('집을 살 수 있다는 안내는 친구 마을에 들어가면 문 앞에 가지 않아도 뜬다', () => {
    usePrefsStore.setState({ seenHints: ['firstEnter', 'friendVillage'] });
    render(<HintBubble />);
    expect(shown()).toBeNull();
    act(() => useRoomStore.setState({ kind: 'friend' }));
    expect(shown()).toBe(textOf('houseDoor'));
  });

  test('집 안에서는 마을 안내 대신 집 안내가 뜨고, 꾸미기 안내는 주인에게만 뜬다', () => {
    useRoomStore.setState({ kind: 'friend' });
    useHomeStore.setState({
      room: { homeId: 'b', mine: false, ownerName: '츄르', catHere: false },
    });
    render(<HintBubble />);
    expect(shown()).toBe(textOf('homeEnter'));
    tap();
    expect(shown()).toBeNull();
    act(() =>
      useHomeStore.setState({
        room: { homeId: 'me', mine: true, ownerName: '나', catHere: false },
      }),
    );
    expect(shown()).toBe(textOf('homeEdit'));
    tap();
    const chair = {
      key: 'furn_chair',
      kind: 'sit',
      label: '앉기',
      target: 'furn_chair:0',
      text: null,
      disabled: false,
      hint: null,
    } as const;
    act(() => useSandboxHud.setState({ floats: [chair] }));
    expect(shown()).toBe(textOf('homeSeat'));
    // 앉으면 떠 있던 안내를 밀어내고 일어나는 법을 알려 준다
    status({ seated: true });
    expect(shown()).toBe(textOf('seated'));
  });

  test('설정의 도움말 탭에 안내가 모두 보인다', () => {
    // 소리 탭의 음량 슬라이더가 쓴다(jsdom에는 없다)
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    useSessionStore.setState({ settingsOpen: true });
    render(<Settings />);
    act(() => {
      screen
        .getByRole('tab', { name: '도움말' })
        .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    });
    const items = Array.from(screen.getByRole('list', { name: '도움말' }).children);
    expect(items.map((li) => li.textContent)).toEqual(HINTS.map((h) => h.text));
  });
});
