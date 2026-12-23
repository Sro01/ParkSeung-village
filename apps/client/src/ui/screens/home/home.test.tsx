import { createProgress, type Home, type PlayerProgress } from '@psv/shared';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import type * as HomeStore from '@/store/home';
import { useHomeStore } from '@/store/home';
import { useCatStore } from '@/store/cat';
import { useSandboxHud } from '@/store/hud';
import { useProgressStore } from '@/store/progress';
import { useRoomStore } from '@/store/room';
import { SandboxHud } from '../SandboxHud';
import { EditBar } from './EditBar';
import { FurnitureShop } from './FurnitureShop';
import { HomeBar } from './HomeBar';
import { HomeDoorSheet } from './HomeDoorSheet';

const calls = vi.hoisted(() => ({
  enterHome: vi.fn(() => Promise.resolve()),
  refreshHomes: vi.fn(() => Promise.resolve()),
  leaveHome: vi.fn(),
  setCatInvited: vi.fn(),
  setShopOpen: vi.fn(),
  selectFurniture: vi.fn(),
  takeOut: vi.fn(() => true),
  rotateSelected: vi.fn(() => true),
  toggleRoomLight: vi.fn(),
  applyStyle: vi.fn(() => true),
  purchase: vi.fn<typeof HomeStore.purchase>(() => null),
}));
vi.mock('@/store/home', async (importOriginal) => ({
  ...(await importOriginal<typeof HomeStore>()),
  ...calls,
}));
vi.mock('@/render/home/furnitureModels', () => ({
  furnitureThumbnails: () => Promise.resolve(new Map()),
}));

vi.mock('@/render/home/homeStyles', () => ({ styleSwatch: () => 'data:,' }));

const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock('@/ui/components/Toast', () => ({ toast }));

const EMPTY_HOME = useHomeStore.getState();
const MY_ROOM = { mine: true, ownerName: '나', catHere: false };

function progress(patch: Partial<PlayerProgress> = {}) {
  useProgressStore.setState({
    progress: { ...createProgress('p1', '나', 'female', 1), ...patch },
  });
}
const homes = (status: 'loading' | 'ready' | 'error', list: Home[] = []) =>
  act(() => useHomeStore.setState({ homes: { status, list } }));
const button = (name: string | RegExp) => screen.getByRole('button', { name });

beforeAll(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
beforeEach(() => {
  vi.clearAllMocks();
  useHomeStore.setState(EMPTY_HOME, true);
  progress();
});
afterEach(cleanup);

describe('101동 현관 시트', () => {
  test('불러오는 중·실패에도 내 집은 들어갈 수 있고, 실패하면 다시 부른다', async () => {
    const user = userEvent.setup();
    useHomeStore.setState({ doorOpen: true, homes: { status: 'loading', list: [] } });
    render(<HomeDoorSheet />);
    expect(screen.getByText('이웃 집을 불러오는 중…')).toBeTruthy();
    await user.click(button('내 집 들어가기'));
    expect(calls.enterHome).toHaveBeenCalledWith();
    homes('error');
    expect(button('내 집 들어가기')).toHaveProperty('disabled', false);
    await user.click(button('다시 불러오기'));
    expect(calls.refreshHomes).toHaveBeenCalledTimes(1);
    homes('ready', [{ homeId: 'me', nickname: '나', mine: true, visitors: 0 }]);
    expect(screen.getByText('같은 마을 주민이 생기면 여기서 놀러 갈 수 있어요')).toBeTruthy();
  });

  test('별명이 같은 이웃도 따로 보이고 고른 집으로 간다. 들어가는 중에는 막힌다', async () => {
    const user = userEvent.setup();
    useHomeStore.setState({ doorOpen: true });
    render(<HomeDoorSheet />);
    homes('ready', [
      { homeId: 'a', nickname: '집사', mine: false, visitors: 0 },
      { homeId: 'b', nickname: '집사', mine: false, visitors: 2 },
    ]);
    expect(screen.getAllByRole('button', { name: /집사네 집/ })).toHaveLength(2);
    await user.click(button(/지금 2명/));
    expect(calls.enterHome).toHaveBeenCalledWith('b');
    act(() => useHomeStore.setState({ entering: true }));
    expect(button('들어가는 중…')).toHaveProperty('disabled', true);
    expect(button(/지금 2명/)).toHaveProperty('disabled', true);
  });
});

describe('마이룸 버튼', () => {
  test('집사 전에는 잠겨 있고 누르면 이유를 알린다', async () => {
    const user = userEvent.setup();
    progress({ affinityPoints: 130 });
    useHomeStore.setState({ room: MY_ROOM });
    render(<HomeBar />);
    expect(screen.getByLabelText('잠김')).toBeTruthy();
    await user.click(button(/씅질이 초대/));
    expect(toast).toHaveBeenCalledWith('집사(7단계)가 되면 초대할 수 있어요 · 지금 3단계');
    expect(calls.setCatInvited).not.toHaveBeenCalled();
  });

  test('집사는 초대하고 배웅한다', async () => {
    const user = userEvent.setup();
    progress({ affinityPoints: 850 });
    useHomeStore.setState({ room: MY_ROOM });
    render(<HomeBar />);
    await user.click(button('씅질이 초대'));
    expect(calls.setCatInvited).toHaveBeenLastCalledWith(true);
    act(() => useHomeStore.setState({ room: { ...MY_ROOM, catHere: true } }));
    await user.click(button('씅질이 배웅'));
    expect(calls.setCatInvited).toHaveBeenLastCalledWith(false);
  });

  test('손님에게는 누구네 집인지와 방 불만 보인다', () => {
    useHomeStore.setState({ room: { mine: false, ownerName: '츄르', catHere: false } });
    render(<HomeBar />);
    expect(screen.getByText('츄르네 집에 놀러 왔어요')).toBeTruthy();
    expect(screen.getAllByRole('button')).toEqual([button('불 끄기')]);
  });

  test('방 불은 주인도 손님도 켜고 끈다', async () => {
    const user = userEvent.setup();
    for (const mine of [true, false]) {
      useHomeStore.setState({ room: { ...MY_ROOM, mine }, roomLightOn: true });
      const { unmount } = render(<HomeBar />);
      await user.click(button('불 끄기'));
      act(() => useHomeStore.setState({ roomLightOn: false }));
      await user.click(button('불 켜기'));
      unmount();
    }
    expect(calls.toggleRoomLight).toHaveBeenCalledTimes(4);
  });
});

describe('꾸미기 스트립', () => {
  test('가구가 없으면 가구점으로 이끈다', async () => {
    const user = userEvent.setup();
    render(<EditBar />);
    expect(screen.getByText('아직 가구가 없어요')).toBeTruthy();
    await user.click(button('가구점'));
    expect(calls.setShopOpen).toHaveBeenCalledWith(true);
  });

  test('놓인 것은 고르고 안 놓인 것은 꺼낸다. 자리가 없거나 못 돌리면 알린다', async () => {
    const user = userEvent.setup();
    progress({
      ownedItems: ['furn_chair', 'furn_plant'],
      homeLayout: [{ id: 'furn_chair', x: 1, z: 1, rot: 0 }],
    });
    useHomeStore.setState({ selectedId: 'furn_chair', problem: 'overlap' });
    render(<EditBar />);
    expect(screen.getByRole('status').textContent).toBe('다른 가구와 겹쳐요');
    await user.click(button(/나무 의자.*놓음/));
    expect(calls.selectFurniture).toHaveBeenCalledWith('furn_chair');
    calls.takeOut.mockReturnValueOnce(false);
    await user.click(button('초록 화분'));
    expect(calls.takeOut).toHaveBeenCalledWith('furn_plant');
    expect(toast).toHaveBeenLastCalledWith('빈자리가 없어요. 다른 가구를 치워 주세요');
    calls.rotateSelected.mockReturnValueOnce(false);
    await user.click(button('돌리기'));
    expect(toast).toHaveBeenLastCalledWith('여기서는 돌릴 수 없어요');
  });
});

describe('가구점', () => {
  const row = (name: string) => within(screen.getByRole('listitem', { name }));

  test('사면 알리고, 막히면 이유를 알린다. 모자라면 버튼이 꺼진다', async () => {
    const user = userEvent.setup();
    progress({ coin: 4 });
    useHomeStore.setState({ shopOpen: true });
    render(<FurnitureShop />);
    expect(row('긴 소파').getByText('3×1칸')).toBeTruthy();
    expect(row('긴 소파').getByText('셋이 앉아요. 빈자리에 씅질이가 와서 쉬어요')).toBeTruthy();
    expect(row('긴 소파').getByRole('button', { name: '16 사기' })).toHaveProperty(
      'disabled',
      true,
    );
    const buy = row('나무 의자').getByRole('button', { name: '4 사기' });
    await user.click(buy);
    expect(toast.success).toHaveBeenCalledWith('나무 의자 구매 완료! 꾸미기에서 놓아 보세요');
    calls.purchase.mockReturnValueOnce('NOT_ENOUGH_COIN');
    await user.click(buy);
    expect(toast.error).toHaveBeenLastCalledWith('씅코인이 모자라요');
    calls.purchase.mockReturnValueOnce('ALREADY_OWNED');
    await user.click(buy);
    expect(toast.error).toHaveBeenLastCalledWith('이미 가지고 있어요');
  });

  test('가진 것은 보유, 꾸미기 중이면 바로 놓고 닫는다', async () => {
    const user = userEvent.setup();
    progress({ ownedItems: ['furn_chair'] });
    useHomeStore.setState({ shopOpen: true });
    render(<FurnitureShop />);
    expect(row('나무 의자').getByRole('button', { name: '보유' })).toBeTruthy();
    act(() => useHomeStore.setState({ editing: true }));
    await user.click(row('나무 의자').getByRole('button', { name: '놓기' }));
    expect(calls.takeOut).toHaveBeenCalledWith('furn_chair');
    expect(calls.setShopOpen).toHaveBeenCalledWith(false);
  });

  test('벽지·바닥: 기본은 처음부터 가졌고, 산 것은 바르고, 안 산 것은 산다', async () => {
    const user = userEvent.setup();
    progress({
      coin: 7,
      ownedItems: ['wall_cream'],
      homeStyle: { wall: 'wall_cream', floor: 'floor_wood' },
    });
    useHomeStore.setState({ shopOpen: true });
    render(<FurnitureShop />);
    await user.click(screen.getByRole('tab', { name: '벽지·바닥' }));
    for (const name of ['크림색 벽지', '나무 바닥'])
      expect(row(name).getByRole('button', { name: '사용 중' })).toHaveProperty('disabled', true);
    await user.click(row('분홍 줄무늬 벽지').getByRole('button', { name: '바르기' }));
    expect(calls.applyStyle).toHaveBeenCalledWith('wall_pink');
    expect(row('민트 물방울 벽지').getByRole('button', { name: '8 사기' })).toHaveProperty(
      'disabled',
      true,
    );
    await user.click(row('진한 나무 바닥').getByRole('button', { name: '6 사기' }));
    expect(calls.purchase).toHaveBeenCalledWith('floor_dark');
    expect(toast.success).toHaveBeenCalledWith('진한 나무 바닥 구매 완료! 바로 발랐어요');
  });
});

describe('마이룸 안의 HUD', () => {
  beforeEach(() => {
    useCatStore.setState({ chasedSince: null, patMash: null });
    useRoomStore.setState({ status: 'connected', kind: 'friend', mapId: 'myroom', selfId: 'me' });
    useSandboxHud.setState({ scene: 'ready', action: null, travel: null, menuOpen: false });
    useHomeStore.setState({ room: MY_ROOM });
  });

  test('미니맵·마을 칩이 없고 메뉴에서 101동으로 나간다', async () => {
    const user = userEvent.setup();
    render(<SandboxHud />);
    expect(screen.queryByRole('button', { name: /미니맵|우리 마을/ })).toBeNull();
    expect(button('이모티콘·채팅')).toBeTruthy();
    await user.click(button('메뉴'));
    await user.click(button('101동으로 나가기'));
    expect(calls.leaveHome).toHaveBeenCalledTimes(1);
  });

  test('꾸미는 동안에는 스트립만 남는다', () => {
    useHomeStore.setState({ editing: true });
    render(<SandboxHud />);
    expect(screen.getByRole('region', { name: '꾸미기' })).toBeTruthy();
    for (const name of ['메뉴', '이모티콘·채팅', '꾸미기'])
      expect(screen.queryByRole('button', { name })).toBeNull();
    act(() => useRoomStore.setState({ status: 'reconnecting' }));
    expect(screen.getByRole('status').textContent).toBe('다시 연결하는 중…');
  });
});
