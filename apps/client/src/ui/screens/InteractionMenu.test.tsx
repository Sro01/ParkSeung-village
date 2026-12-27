import { dayKey } from '@psv/game-core';
import {
  INTERACTIONS,
  createProgress,
  type InteractionDef,
  type PlayerProgress,
} from '@psv/shared';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type * as catStore from '@/store/cat';
import { useCatStore } from '@/store/cat';
import { EMPTY_STATUS } from '@/store/catFlow';
import { useProgressStore } from '@/store/progress';
import { InteractionMenu } from './InteractionMenu';

const choose = vi.hoisted(() => vi.fn());
vi.mock('@/store/cat', async (importOriginal) => ({
  ...(await importOriginal<typeof catStore>()),
  chooseInteraction: choose,
}));

function seed(patch: Partial<PlayerProgress> = {}) {
  useProgressStore.setState({
    progress: { ...createProgress('p1', '집사', 'female', 1), ...patch },
  });
}

const button = (name: RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });

describe('InteractionMenu', () => {
  beforeEach(() => {
    choose.mockClear();
    seed();
    useCatStore.setState({ menuOpen: true, pending: null, status: EMPTY_STATUS });
  });
  afterEach(cleanup);

  test('닫혀 있으면 그리지 않는다', () => {
    useCatStore.setState({ menuOpen: false });
    render(<InteractionMenu />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('메뉴 밖을 누르면 닫히고, 안이나 메뉴가 띄운 친밀도 패널을 눌러서는 닫히지 않는다', async () => {
    const pressed = vi.fn();
    render(
      <>
        <InteractionMenu />
        <p>마을</p>
        <button onClick={pressed}>되살아난 버튼</button>
        <button onClick={pressed}>점프</button>
      </>,
    );
    const user = userEvent.setup();
    const open = () => useCatStore.getState().menuOpen;
    await user.click(button(/^더 보기/));
    await user.click(button(/낯선 주민/));
    await user.click(screen.getByText('오늘 0/60'));
    expect(open()).toBe(true);
    await user.keyboard('{Escape}');
    expect(open()).toBe(true);
    fireEvent.pointerDown(screen.getByText('마을'));
    expect(open()).toBe(false);
    // 같은 손짓의 click이 손가락 밑에 새로 뜬 버튼으로 가면 버리고, 처음 누른 버튼이면 그대로 누른다
    fireEvent.click(button(/^되살아난/), { detail: 1 });
    expect(pressed).not.toHaveBeenCalled();
    act(() => useCatStore.setState({ menuOpen: true }));
    await user.click(button(/^점프/));
    expect(open()).toBe(false);
    expect(pressed).toHaveBeenCalledTimes(1);
  });

  test('1단계: 열린 북어·팡팡만 줄에 있고 잠긴 것은 "더 보기"에서 필요 단계 이름과 함께 보인다', async () => {
    render(<InteractionMenu />);
    const user = userEvent.setup();
    expect(button(/^북어 드리기/).disabled).toBe(false);
    expect(button(/^궁디팡팡/).disabled).toBe(false);
    expect(screen.queryByRole('button', { name: /^같이 산책하기/ })).toBeNull();
    await user.click(button(/^더 보기/));
    expect(button(/^같이 산책하기 \(캔따개부터\)/).disabled).toBe(true);
    expect(button(/^츄르 주기 \(츄르 셔틀부터\)/).disabled).toBe(true);
    await user.click(button(/^궁디팡팡/));
    expect(choose).toHaveBeenCalledWith(expect.objectContaining({ id: 'pat', kind: 'interact' }));
  });

  test('머리에 단계 이름·진행 바·다음 단계까지를 보이고, 누르면 친밀도 패널이 열린다', async () => {
    seed({ affinityPoints: 130 });
    render(<InteractionMenu />);
    const user = userEvent.setup();
    expect(screen.getByText('북어 셔틀')).toBeTruthy();
    expect(screen.getByText('다음 ‘캔따개’까지 110')).toBeTruthy();
    expect(
      screen.getByRole('progressbar', { name: '친밀도 진행' }).getAttribute('aria-valuenow'),
    ).toBe('8');
    expect(screen.queryByText('오늘 0/60')).toBeNull();
    await user.click(button(/북어 셔틀/));
    expect(screen.getByText('오늘 0/60')).toBeTruthy();
  });

  test('오늘 얻은 양은 저장된 날이 오늘일 때만 센다', async () => {
    seed({ affinityDay: { dayKey: dayKey(Date.now()), gained: 17, perInteraction: {} } });
    render(<InteractionMenu />);
    await userEvent.setup().click(button(/낯선 주민/));
    expect(screen.getByText('오늘 17/60')).toBeTruthy();
  });

  test('7단계는 "집사 ✓"만 보이고 다음 단계 줄이 없다', () => {
    seed({ affinityPoints: 900 });
    render(<InteractionMenu />);
    expect(screen.getByText('집사 ✓')).toBeTruthy();
    expect(screen.queryByText(/까지/)).toBeNull();
  });

  test('메뉴가 닫히면 패널도 닫힌다', async () => {
    render(<InteractionMenu />);
    await userEvent.setup().click(button(/낯선 주민/));
    expect(screen.getByText('오늘 0/60')).toBeTruthy();
    act(() => useCatStore.setState({ menuOpen: false }));
    expect(screen.queryByText('오늘 0/60')).toBeNull();
    act(() => useCatStore.setState({ menuOpen: true }));
    expect(screen.queryByText('오늘 0/60')).toBeNull();
  });

  test('버튼마다 받는 친밀도를 "친밀도 +N"으로 보이고, 오늘 못 받으면 "친밀도는 내일"이 대신한다', () => {
    const { pat, giveBugeo } = INTERACTIONS;
    seed({
      affinityDay: {
        dayKey: dayKey(Date.now()),
        gained: 5,
        perInteraction: { pat: pat.dailyLimit },
      },
    });
    render(<InteractionMenu />);
    expect(button(/^북어 드리기/).textContent).toContain(`친밀도 +${giveBugeo.affinity}`);
    const patButton = button(/^궁디팡팡/);
    expect(patButton.textContent).toContain('친밀도는 내일');
    expect(patButton.textContent).not.toContain('친밀도 +');
  });

  test('북어가 없으면 막고 보유 수 0을 보인다', () => {
    seed({ bugeo: 0, coin: 0 });
    render(<InteractionMenu />);
    expect(button(/^북어 드리기 \(북어가 없어요\)/).disabled).toBe(true);
    expect(screen.getByText(/🐟 0/)).toBeTruthy();
  });

  test('독점 진행 중이면 "그만하기", 쫓기는 중이면 북어만', () => {
    seed({ affinityPoints: 400 });
    useCatStore.setState({ status: { ...EMPTY_STATUS, exclusive: 'hold' } });
    const { unmount } = render(<InteractionMenu />);
    expect(button(/^안기 그만하기/).disabled).toBe(false);
    unmount();
    useCatStore.setState({ status: { ...EMPTY_STATUS, chased: true } });
    render(<InteractionMenu />);
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      null,
      '북어 드리기',
      '메뉴 닫기',
    ]);
  });

  test('기분이 나쁜 날은 경고를 보인다', () => {
    useCatStore.setState({ status: { ...EMPTY_STATUS, mood: 'grumpy' } });
    render(<InteractionMenu />);
    expect(screen.getByRole('note').textContent).toContain('기분이 안 좋아 보인다');
  });

  test('정의를 하나 더한 가짜 데이터도 그대로 그린다', () => {
    const extra = { ...INTERACTIONS.pat, label: '꼬리 잡기 놀이' } satisfies InteractionDef;
    render(<InteractionMenu defs={[...Object.values(INTERACTIONS), extra]} />);
    expect(button(/^꼬리 잡기 놀이/).disabled).toBe(false);
  });
});
