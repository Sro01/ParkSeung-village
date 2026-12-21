import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { useCatStore } from '@/store/cat';
import { AffinityToast, GainPop } from './AffinityToast';

describe('AffinityToast', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    useCatStore.setState({ levelUp: null, gain: null });
  });

  test('새 단계 이름과 새로 열린 상호작용을 보이고, 확인하면 닫힌다', async () => {
    useCatStore.setState({
      levelUp: {
        key: 1,
        level: 2,
        name: '츄르 셔틀',
        unlocked: ['츄르 주기', '머리 쓰다듬기'],
        bugeo: 2,
      },
    });
    render(<AffinityToast />);
    const card = screen.getByRole('alertdialog');
    expect(card.textContent).toContain('2단계 · 츄르 셔틀');
    expect(card.textContent).toContain('새로 할 수 있어요: 츄르 주기, 머리 쓰다듬기');
    expect(card.textContent).toContain('북어 +2');
    await userEvent.setup().click(screen.getByRole('button', { name: '좋아요' }));
    expect(useCatStore.getState().levelUp).toBeNull();
  });

  test('보너스가 없으면 북어 줄을 보이지 않는다', () => {
    useCatStore.setState({
      levelUp: { key: 1, level: 2, name: '츄르 셔틀', unlocked: [], bugeo: 0 },
    });
    render(<AffinityToast />);
    expect(screen.getByRole('alertdialog').textContent).not.toContain('북어 +');
  });

  test('6초 뒤 저절로 닫힌다', () => {
    vi.useFakeTimers();
    useCatStore.setState({
      levelUp: { key: 1, level: 3, name: '북어 셔틀', unlocked: [], bugeo: 3 },
    });
    render(<AffinityToast />);
    act(() => void vi.advanceTimersByTime(6000));
    expect(useCatStore.getState().levelUp).toBeNull();
  });

  test('얻은 점수를 "+N"으로 띄운다', () => {
    useCatStore.setState({ gain: { key: 1, amount: 4 } });
    render(<GainPop />);
    expect(screen.getByText('친밀도 +4 💗')).toBeTruthy();
  });
});
