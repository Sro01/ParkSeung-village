import { createProgress } from '@psv/shared';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useCatStore } from '@/store/cat';
import { EMPTY_STATUS } from '@/store/catFlow';
import { useProgressStore } from '@/store/progress';
import { CatHud } from './CatHud';
import { ChaseBanner, chaseDay } from './ChaseBanner';

describe('ChaseBanner', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useProgressStore.setState({ progress: createProgress('p1', '집사', 'female', 1) });
    useCatStore.setState({
      chasedSince: null,
      chasePatReady: false,
      statueReady: false,
      status: EMPTY_STATUS,
      patMash: null,
      levelUp: null,
    });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  test('날수는 초당 6일, 첫날은 1일째', () => {
    expect(chaseDay(0)).toBe(1);
    expect(chaseDay(1000)).toBe(6);
    expect(chaseDay(61_000)).toBe(366);
  });

  test('쫓기는 동안 "쫓기는 중… N일째"가 시간에 따라 오른다', () => {
    let t = 10_000;
    useCatStore.setState({ chasedSince: t, status: { ...EMPTY_STATUS, chased: true } });
    render(<ChaseBanner now={() => t} />);
    expect(screen.getByRole('status').textContent).toContain('이장님에게 쫓기는 중… 1일째');
    t += 2000;
    act(() => void vi.advanceTimersByTime(50));
    expect(screen.getByRole('status').textContent).toContain('12일째');
    expect(screen.getByRole('status').textContent).toContain('북어를 드리고 궁디팡팡!');
  });

  test('북어가 없으면 사 먹이라고, 요구 중이면 요구 배너', () => {
    useProgressStore.setState({
      progress: { ...createProgress('p1', '집사', 'female', 1), bugeo: 0, coin: 0 },
    });
    useCatStore.setState({
      chasedSince: 1,
      statueReady: true,
      status: { ...EMPTY_STATUS, chased: true },
    });
    const { unmount } = render(<ChaseBanner now={() => 1} />);
    expect(screen.getByRole('status').textContent).toContain('석상에서 씅코인을 받아 사자');
    act(() => useCatStore.setState({ statueReady: false }));
    expect(screen.getByRole('status').textContent).toContain('간식에서 사거나 60초 버티자');
    expect(screen.getByRole('status').textContent).not.toContain('석상');
    unmount();
    useCatStore.setState({ chasedSince: null, status: { ...EMPTY_STATUS, demandedMe: true } });
    render(<ChaseBanner />);
    expect(screen.getByRole('status').textContent).toContain('이장님이 북어를 달라신다!');
  });

  test('연타하는 동안 같은 줄의 배너와 단계 상승 카드는 비켰다가 끝나면 돌아온다', () => {
    useCatStore.setState({
      chasedSince: 1,
      status: { ...EMPTY_STATUS, chased: true },
      patMash: { key: 1, reason: 'chase' },
    });
    render(<CatHud />);
    expect(screen.getByTestId('pat-mash')).toBeTruthy();
    expect(screen.queryByText(/쫓기는 중/)).toBeNull();
    const levelUp = { key: 1, level: 2, name: '츄르 셔틀', unlocked: [], coin: 0 };
    act(() => useCatStore.setState({ levelUp }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    act(() => useCatStore.setState({ patMash: null }));
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    act(() => useCatStore.setState({ levelUp: null }));
    expect(screen.getByText(/쫓기는 중/)).toBeTruthy();
  });
});
