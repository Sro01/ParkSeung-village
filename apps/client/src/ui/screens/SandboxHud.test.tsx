import { createProgress } from '@psv/shared';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { flyCoins } from '@/render/coinFly';
import { useCatStore } from '@/store/cat';
import { useHomeStore } from '@/store/home';
import { floatEl, setFloatHandler, useSandboxHud } from '@/store/hud';
import { useProgressStore } from '@/store/progress';
import type * as roomStore from '@/store/room';
import { useRoomStore } from '@/store/room';
import { useSessionStore } from '@/store/session';
import { EMPTY_SNOW } from '@/render/sandbox/snow/snowPlay';
import { useSnowStore } from '@/store/snow';
import { SandboxHud } from './SandboxHud';

const toast = vi.hoisted(() => vi.fn());
const travel = vi.hoisted(() => vi.fn());
const eventOpen = vi.hoisted(() => vi.fn(() => true));
vi.mock('@/ui/components/Toast', () => ({ toast }));
vi.mock('@/store/room', async (importOriginal) => ({
  ...(await importOriginal<typeof roomStore>()),
  travelToMap: travel,
}));
vi.mock('@/platform/xmasEvent', () => ({ useXmasOpen: eventOpen, xmasOpen: eventOpen }));

describe('SandboxHud', () => {
  beforeAll(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });
  beforeEach(() => {
    useCatStore.setState({ chasedSince: null, patMash: null });
    useProgressStore.setState({
      progress: {
        ...createProgress('p1', '고양이집사', 'female', 1),
        coin: 9,
        bugeo: 7,
        affinityPoints: 130,
      },
    });
    useRoomStore.setState({
      status: 'connected',
      kind: 'public',
      mapId: 'parkseung',
      channelLabel: '박승마을 1채널',
      playerCount: 3,
      selfId: 'me',
      residents: { me: '고양이집사' },
    });
    useSandboxHud.setState({
      scene: 'ready',
      chatOpen: false,
      menuOpen: false,
      floats: [],
    });
  });
  afterEach(cleanup);

  test('늘 보이는 것: 메뉴 버튼, 채널·인원·북어 칩, 미니맵, 채팅 버튼. 보조 기능 버튼은 접혀 있다', () => {
    render(<SandboxHud />);
    expect(screen.getByTestId('channel-label').textContent).toBe('박승마을 1채널');
    expect(screen.getByTestId('player-count').textContent).toBe('3명');
    expect(screen.getByLabelText('씅코인 9개')).toBeTruthy();
    expect(screen.getByLabelText('북어 7개')).toBeTruthy();
    expect(screen.getByRole('button', { name: '메뉴' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '미니맵 크게 보기' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '이모티콘·채팅' })).toBeTruthy();
    for (const name of ['옷장', '도감', '랭킹', '설정', '나가기']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    expect(document.querySelector('[data-session-id="me"]')).toBeTruthy();
  });

  test('공개 채널은 친구 마을 안내 칩, 친구 마을은 발전도 칩을 보인다', () => {
    const { unmount } = render(<SandboxHud />);
    expect(
      screen.getByRole('button', { name: '친구 마을을 만들면 처음부터 직접 꾸밀 수 있어요' }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /우리 마을/ })).toBeNull();
    unmount();
    useRoomStore.setState({ kind: 'friend', decorationCount: 4 });
    render(<SandboxHud />);
    expect(screen.getByRole('button', { name: '우리 마을 발전도 4/10' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /친구 마을을 만들면/ })).toBeNull();
  });

  test('메뉴 서랍: 단계·북어를 보이고, 항목을 고르면 서랍을 닫고 그 화면을 연다. 여는 동안 미니맵을 내린다', async () => {
    const user = userEvent.setup();
    const openWardrobe = vi.fn();
    const setSettingsOpen = vi.fn();
    useSessionStore.setState({ openWardrobe, setSettingsOpen });
    render(<SandboxHud />);
    await user.click(screen.getByRole('button', { name: '메뉴' }));
    const drawer = screen.getByRole('dialog', { name: '메뉴' });
    expect(drawer.textContent).toContain('북어 셔틀');
    expect(drawer.textContent).toContain('다음 ‘캔따개’까지 110');
    expect(drawer.textContent).toContain('씅코인 9개');
    expect(drawer.textContent).toContain('북어 7개');
    expect(screen.getByRole('progressbar', { name: '친밀도 진행' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '미니맵 크게 보기' })).toBeNull();
    for (const name of ['옷장', '도감', '랭킹', '설정', '나가기']) {
      expect(screen.getByRole('button', { name })).toBeTruthy();
    }
    await user.click(screen.getByRole('button', { name: '옷장' }));
    expect(openWardrobe).toHaveBeenCalledTimes(1);
    expect(useSandboxHud.getState().menuOpen).toBe(false);
    expect(screen.queryByRole('dialog', { name: '메뉴' })).toBeNull();

    await user.click(screen.getByRole('button', { name: '메뉴' }));
    await user.click(screen.getByRole('button', { name: '설정' }));
    expect(setSettingsOpen).toHaveBeenCalledWith(true);
  });

  test('메뉴에서 크리스마스 마을을 오간다. 쫓기는 동안은 막고, 이벤트가 끝나면 사라진다', async () => {
    const user = userEvent.setup();
    useRoomStore.setState({ kind: 'friend' });
    const { unmount } = render(<SandboxHud />);
    const row = (name: RegExp) => screen.queryByRole<HTMLButtonElement>('button', { name });
    await user.click(row(/^메뉴$/)!);
    act(() => useCatStore.setState({ chasedSince: 1 }));
    expect(row(/크리스마스 마을로/)!.disabled).toBe(true);
    act(() => useCatStore.setState({ chasedSince: null }));
    await user.click(row(/크리스마스 마을로/)!);
    expect(travel).toHaveBeenLastCalledWith('xmas');

    act(() => useRoomStore.setState({ mapId: 'xmas' }));
    await user.click(row(/^메뉴$/)!);
    expect(row(/크리스마스 마을로/)).toBeNull();
    await user.click(row(/박승마을로 돌아가기/)!);
    expect(travel).toHaveBeenLastCalledWith('parkseung');
    unmount();

    eventOpen.mockReturnValue(false);
    useRoomStore.setState({ mapId: 'parkseung' });
    render(<SandboxHud />);
    await user.click(row(/^메뉴$/)!);
    expect(row(/크리스마스 마을로/)).toBeNull();
    eventOpen.mockReturnValue(true);
  });

  test('메뉴 서랍은 Esc와 닫기 버튼으로 닫힌다', async () => {
    const user = userEvent.setup();
    render(<SandboxHud />);
    await user.click(screen.getByRole('button', { name: '메뉴' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: '메뉴' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '메뉴' }));
    await user.click(screen.getByRole('button', { name: '닫기' }));
    expect(screen.queryByRole('dialog', { name: '메뉴' })).toBeNull();
  });

  test('채팅은 닫기 버튼으로만 닫힌다: Esc·바깥 누름·씅질이 메뉴·쫓김에도 남는다. 닫혀 있으면 쫓기는 동안 버튼을 숨긴다', async () => {
    const user = userEvent.setup();
    render(<SandboxHud />);
    await user.click(screen.getByRole('button', { name: '이모티콘·채팅' }));
    expect(screen.getByRole('log')).toBeTruthy();
    await user.keyboard('{Escape}');
    await user.click(document.body);
    act(() => useCatStore.setState({ menuOpen: true }));
    act(() => useCatStore.setState({ menuOpen: false, chasedSince: 1 }));
    expect(screen.getByRole('log')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '채팅 접기' }));
    expect(screen.queryByRole('log')).toBeNull();
    expect(screen.queryByRole('button', { name: '이모티콘·채팅' })).toBeNull();
  });

  test('장소 버튼: 맵 이동·집·미니게임은 이름을 보이고 나머지는 아이콘만, 막히면 까닭을 보인다', async () => {
    const user = userEvent.setup();
    const onFloat = vi.fn();
    setFloatHandler(onFloat);
    const statue = {
      key: 'place:statue',
      kind: 'statue',
      target: 'statue',
      label: '씅코인 받기',
      text: null,
      disabled: false,
      hint: null,
    } as const;
    useSandboxHud.setState({
      floats: [
        statue,
        {
          key: 'place:entrance',
          kind: 'minigame',
          target: 'flee366',
          label: '366일 도망 시작',
          text: '366일 도망',
          disabled: true,
          hint: '이장님이 따라와서 못 들어가요',
        },
      ],
    });
    render(<SandboxHud />);
    const claim = () => screen.getByRole<HTMLButtonElement>('button', { name: '씅코인 받기' });
    expect(claim().textContent).toBe('E');
    await user.click(claim());
    expect(onFloat).toHaveBeenCalledWith(statue);
    const game = screen.getByRole<HTMLButtonElement>('button', { name: '366일 도망 시작' });
    expect(game.textContent).toBe('366일 도망');
    expect(game.disabled).toBe(true);
    expect(screen.getByText('이장님이 따라와서 못 들어가요')).toBeTruthy();
    // 받은 직후 막혀도 코인이 날아올 자리는 남는다
    const hint = '내일 또 받을 수 있어요';
    act(() => useSandboxHud.setState({ floats: [{ ...statue, disabled: true, hint }] }));
    expect(document.querySelector('[data-coin-source="statue"]')).toBe(claim());
    expect(screen.getByText(hint)).toBeTruthy();
    setFloatHandler(null);
  });

  test('불러오는 중·다시 연결 중을 알린다', () => {
    useSandboxHud.setState({ scene: 'loading' });
    useRoomStore.setState({ status: 'reconnecting' });
    render(<SandboxHud />);
    expect(screen.getByText('마을을 불러오는 중…')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('다시 연결하는 중');
  });

  test('떠 있는 버튼: 누르면 그 물건의 키로 알리고, 시트가 열리면 숨는다. 채팅을 펴 두어도 남는다', async () => {
    const user = userEvent.setup();
    const onFloat = vi.fn();
    setFloatHandler(onFloat);
    const face = { label: '눕기', text: null, disabled: false, hint: null };
    const bed = { key: 'furn_bed', kind: 'lie', target: 'furn_bed:1', ...face } as const;
    useSandboxHud.setState({ floats: [bed] });
    render(<SandboxHud />);
    await user.click(screen.getByRole('button', { name: '눕기' }));
    expect(onFloat).toHaveBeenCalledWith(bed);
    expect(floatEl('furn_bed')?.style.transform).toContain('-200vw');
    act(() => useSandboxHud.setState({ chatOpen: true }));
    expect(screen.getByRole('button', { name: '눕기' })).toBeTruthy();
    act(() => useSandboxHud.setState({ menuOpen: true }));
    expect(screen.queryByRole('button', { name: '눕기' })).toBeNull();
    expect(floatEl('furn_bed')).toBeUndefined();
    setFloatHandler(null);
  });

  test('날아가던 코인은 연출·꾸미기로 화면이 바뀌면 함께 사라진다', () => {
    vi.useFakeTimers();
    // jsdom에는 animate가 없다
    HTMLElement.prototype.animate = () => ({}) as Animation;
    render(<SandboxHud />);
    const coins = () => document.querySelectorAll('[data-coin-fx]');
    const drop = () => {
      flyCoins('statue', 1);
      vi.advanceTimersByTime(20);
      // 받은 곳(석상 버튼)이 없으면 +N만 뜬다
      expect(coins()).toHaveLength(1);
    };
    drop();
    act(() => useSandboxHud.setState({ reveal: { phase: 'title', canSkip: true } }));
    expect(coins()).toHaveLength(0);
    act(() => useSandboxHud.setState({ reveal: null }));
    drop();
    act(() => useHomeStore.setState({ editing: true }));
    expect(coins()).toHaveLength(0);
    act(() => useHomeStore.setState({ editing: false }));
    vi.useRealTimers();
    Reflect.deleteProperty(HTMLElement.prototype, 'animate');
  });

  test('마을 안내 토스트는 씅코인 칩을 덮지 않게 아래 가운데에 띄우고 터치를 막지 않는다', () => {
    render(<SandboxHud />);
    act(() => useCatStore.setState({ toasts: [{ key: 1, text: '이장님이 기분 좋아 보인다' }] }));
    expect(toast).toHaveBeenCalledWith('이장님이 기분 좋아 보인다', {
      position: 'bottom-center',
      style: { pointerEvents: 'none' },
    });
  });

  test('눈 놀이 맵에서는 안내 토스트가 눈 버튼을 덮지 않게 왼쪽 아래에 띄운다', () => {
    useSnowStore.setState({ status: EMPTY_SNOW });
    render(<SandboxHud />);
    act(() =>
      useCatStore.setState({ toasts: [{ key: 2, text: '조금 더 굴려야 세울 수 있어요' }] }),
    );
    expect(toast).toHaveBeenCalledWith('조금 더 굴려야 세울 수 있어요', {
      position: 'bottom-left',
      style: { pointerEvents: 'none' },
    });
    useSnowStore.setState({ status: null });
  });
});
