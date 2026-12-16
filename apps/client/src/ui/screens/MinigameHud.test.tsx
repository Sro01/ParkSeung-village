import { cleanup, render, screen } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { hudFrame, resetHud, setHud, setHudActionHandler } from '@/store/hud';
import { useSessionStore } from '@/store/session';
import { MinigameHud } from './MinigameHud';

describe('MinigameHud', () => {
  beforeEach(() => {
    resetHud();
    useSessionStore.setState({
      screen: 'minigame',
      minigame: { id: 'flee366', status: 'ready' },
    } as never);
  });
  afterEach(cleanup);

  test('점수·시간은 프레임 통로로 DOM에 직접 쓰이고, 보조 수치는 칩으로 나뉜다', () => {
    render(<MinigameHud />);
    act(() =>
      setHud({
        scoreUnit: '일째',
        showTimer: true,
        stats: ['걸림 0/3', '북어 1/3'],
        meterLabel: '씅질이와의 거리',
      }),
    );
    hudFrame.score('12');
    hudFrame.timer('9.5');
    expect(screen.getByTestId('hud-score').textContent).toBe('12');
    expect(screen.getByLabelText('남은 시간').textContent).toBe('9.5');
    expect(screen.getByText('걸림 0/3')).toBeTruthy();
    expect(screen.getByText('북어 1/3')).toBeTruthy();
    expect(screen.getByText('씅질이와의 거리')).toBeTruthy();
  });

  test('행동 버튼은 누르면 처리기를 부르고, 라벨이 없으면 숨는다', () => {
    const handler = vi.fn();
    setHudActionHandler(handler);
    render(<MinigameHud />);
    expect(screen.queryByRole('button', { name: '북어 던지기' })).toBeNull();
    act(() => setHud({ actionLabel: '북어 던지기' }));
    const button = screen.getByRole('button', { name: '북어 던지기' });
    button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
