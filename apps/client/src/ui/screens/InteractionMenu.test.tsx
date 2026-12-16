import { INTERACTIONS, createProgress, type InteractionDef, type PlayerProgress } from '@psv/shared';
import { cleanup, render, screen } from '@testing-library/react';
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
  useProgressStore.setState({ progress: { ...createProgress('p1', '집사', 'female', 1), ...patch } });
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

  test('북어가 없으면 막고 보유 수 0을 보인다', () => {
    seed({ bugeo: 0 });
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
