import {
  createProgress,
  exposedParts,
  OUTFIT_ITEMS,
  type Gender,
  type Outfit,
  type OutfitItemDef,
} from '@psv/shared';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useProgressStore } from '@/store/progress';
import { useSessionStore } from '@/store/session';
import { Wardrobe } from './Wardrobe';

const preview = vi.hoisted(() => ({
  setOutfit: vi.fn<(o: Outfit) => void>(),
  close: vi.fn<() => void>(),
  open: vi.fn(),
}));
vi.mock('@/render/wardrobePreview', () => ({
  openWardrobePreview: preview.open,
}));

function start(coin: number, gender: Gender = 'female', patch: object = {}) {
  useProgressStore.setState({
    progress: { ...createProgress('p1', '테스터', gender, 1), coin, ...patch },
  });
}

const progress = () => {
  const p = useProgressStore.getState().progress;
  if (!p) throw new Error('진행 없음');
  return p;
};

const row = (name: string) => within(screen.getByRole('listitem', { name }));

describe('Wardrobe', () => {
  beforeEach(() => {
    preview.setOutfit.mockClear();
    preview.close.mockClear();
    preview.open.mockReset();
    preview.open.mockResolvedValue({ setOutfit: preview.setOutfit, close: preview.close });
    useSessionStore.setState({ screen: 'wardrobe', closetFrom: 'lobby' });
  });
  afterEach(cleanup);

  test('씅코인이 모자라면 사기 버튼이 꺼져 있다', () => {
    start(5);
    render(<Wardrobe />);
    expect(row('흰 반팔').getByRole('button', { name: /사기/ })).toHaveProperty('disabled', true);
    expect(row('빨간 긴팔').getByRole('button', { name: /사기/ })).toHaveProperty(
      'disabled',
      false,
    );
  });

  test('기본 옷은 처음부터 보유·착용 중이다', () => {
    start(0);
    render(<Wardrobe />);
    expect(row('기본 긴팔').getByRole('button', { name: '착용 중' })).toHaveProperty(
      'disabled',
      true,
    );
    expect(row('기본 긴팔').getByText('보유')).toBeTruthy();
  });

  test('반팔은 팔이 드러난다는 경고와 긴/짧음 표시가 있다', () => {
    start(10);
    render(<Wardrobe />);
    expect(row('흰 반팔').getByText(/팔이 드러나요 — 물릴 수 있어요/)).toBeTruthy();
    expect(row('흰 반팔').getByText('반팔')).toBeTruthy();
    expect(row('빨간 긴팔').getByText('긴팔')).toBeTruthy();
    expect(row('빨간 긴팔').queryByText(/드러나요/)).toBeNull();
    expect(row('브이넥 반팔').getByText(/팔·목이 드러나요/)).toBeTruthy();
  });

  test('사면 씅코인이 줄고 보유가 되며, 입으면 진행의 옷이 바뀐다', async () => {
    const user = userEvent.setup();
    start(10);
    render(<Wardrobe />);
    await user.click(row('흰 반팔').getByRole('button', { name: /사기/ }));
    expect(progress().coin).toBe(4);
    expect(progress().ownedItems).toContain('top_short_white');
    expect(progress().outfit.top).toBe('top_basic');

    await user.click(row('흰 반팔').getByRole('button', { name: '입기' }));
    expect(progress().outfit.top).toBe('top_short_white');
    expect(exposedParts(progress().outfit)).toEqual(['leftArm', 'rightArm']);
    expect(row('흰 반팔').getByRole('button', { name: '착용 중' })).toHaveProperty(
      'disabled',
      true,
    );
  });

  test('고르기만 하면 미리보기만 바뀌고 진행은 그대로다(사기 전에도 입어 보기)', async () => {
    const user = userEvent.setup();
    start(0);
    render(<Wardrobe />);
    await waitFor(() => expect(preview.open).toHaveBeenCalledWith('female', progress().outfit));
    await user.click(row('흰 반팔').getByRole('button', { name: /흰 반팔/ }));
    expect(preview.setOutfit).toHaveBeenLastCalledWith({
      ...progress().outfit,
      top: 'top_short_white',
    });
    expect(progress().outfit.top).toBe('top_basic');
    expect(progress().coin).toBe(0);
  });

  test('성별에 맞는 하의만 보인다', async () => {
    const user = userEvent.setup();
    start(0, 'male');
    render(<Wardrobe />);
    await user.click(screen.getByRole('tab', { name: '하의' }));
    expect(screen.getByRole('listitem', { name: '체육복 반바지' })).toBeTruthy();
    expect(screen.queryByRole('listitem', { name: '분홍 치마' })).toBeNull();
  });

  test('모자를 쓰고 벗을 수 있다', async () => {
    const user = userEvent.setup();
    start(10);
    render(<Wardrobe />);
    await user.click(screen.getByRole('tab', { name: '모자' }));
    await user.click(row('빨간 모자').getByRole('button', { name: /사기/ }));
    await user.click(row('빨간 모자').getByRole('button', { name: '입기' }));
    expect(progress().outfit.hat).toBe('hat_cap_red');
    await user.click(row('모자 없음').getByRole('button', { name: '벗기' }));
    expect(progress().outfit.hat).toBeNull();
  });

  test('간식 탭: 츄르를 씅코인 3개로 사고 보유 수가 보인다', async () => {
    const user = userEvent.setup();
    start(7, 'female', { churu: 1 });
    render(<Wardrobe />);
    await user.click(screen.getByRole('tab', { name: '간식' }));
    expect(screen.getByLabelText('씅코인 7개, 북어 3개, 츄르 1개')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /츄르 사기/ }));
    expect(progress().coin).toBe(4);
    expect(progress().churu).toBe(2);
    expect(screen.getByLabelText('씅코인 4개, 북어 3개, 츄르 2개')).toBeTruthy();
  });

  test('간식 탭: 씅코인이 3개 미만이면 못 산다', async () => {
    const user = userEvent.setup();
    start(2);
    render(<Wardrobe />);
    await user.click(screen.getByRole('tab', { name: '간식' }));
    expect(screen.getByRole('button', { name: /츄르 사기/ })).toHaveProperty('disabled', true);
  });

  test('간식 탭: 북어를 씅코인 1개로 산다', async () => {
    const user = userEvent.setup();
    start(1);
    render(<Wardrobe />);
    await user.click(screen.getByRole('tab', { name: '간식' }));
    await user.click(screen.getByRole('button', { name: '북어 사기' }));
    expect(progress()).toMatchObject({ coin: 0, bugeo: 4 });
    expect(screen.getByRole('button', { name: '북어 사기' })).toHaveProperty('disabled', true);
  });

  test('츄르 셔틀 전에는 쓸 수 있는 때를 안내한다', async () => {
    const user = userEvent.setup();
    start(5);
    render(<Wardrobe />);
    await user.click(screen.getByRole('tab', { name: '간식' }));
    expect(screen.getByText('츄르 셔틀이 되면 드릴 수 있어요')).toBeTruthy();
    cleanup();

    start(5, 'female', { affinityPoints: 40 });
    render(<Wardrobe />);
    await user.click(screen.getByRole('tab', { name: '간식' }));
    expect(screen.queryByText(/드릴 수 있어요/)).toBeNull();
  });

  test('정의를 하나 더하면 목록에 자동으로 나온다', async () => {
    const extra: OutfitItemDef = {
      id: 'top_test_new',
      name: '시험용 옷',
      slot: 'top',
      shape: 'short',
      exposes: ['neck'],
      price: 2,
      gender: 'any',
      color: '#123456',
    };
    (OUTFIT_ITEMS as OutfitItemDef[]).push(extra);
    try {
      start(5);
      render(<Wardrobe />);
      expect(screen.getByRole('listitem', { name: '시험용 옷' })).toBeTruthy();
      expect(row('시험용 옷').getByText(/목이 드러나요/)).toBeTruthy();
    } finally {
      (OUTFIT_ITEMS as OutfitItemDef[]).pop();
    }
  });

  test('닫으면 미리보기를 내리고 연 화면으로 돌아간다', async () => {
    const user = userEvent.setup();
    start(0);
    const view = render(<Wardrobe />);
    await waitFor(() => expect(preview.open).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: '닫기' }));
    expect(useSessionStore.getState().screen).toBe('lobby');
    view.unmount();
    await waitFor(() => expect(preview.close).toHaveBeenCalledTimes(1));
  });

  test('미리보기가 열리기 전에 닫아도 나중에 열린 미리보기를 내린다', async () => {
    let resolve: (v: {
      setOutfit: typeof preview.setOutfit;
      close: typeof preview.close;
    }) => void = () => {};
    preview.open.mockReturnValue(new Promise((r) => (resolve = r)));
    start(0);
    const view = render(<Wardrobe />);
    await waitFor(() => expect(preview.open).toHaveBeenCalled());
    view.unmount();
    resolve({ setOutfit: preview.setOutfit, close: preview.close });
    await waitFor(() => expect(preview.close).toHaveBeenCalledTimes(1));
  });

  test('미리보기를 못 열어도(WebGL 없음) 옷장은 쓸 수 있다', async () => {
    const user = userEvent.setup();
    preview.open.mockRejectedValue(new Error('no webgl'));
    start(10);
    render(<Wardrobe />);
    await user.click(row('빨간 긴팔').getByRole('button', { name: /사기/ }));
    expect(progress().ownedItems).toContain('top_long_red');
  });
});
