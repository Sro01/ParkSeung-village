import { BODY_PARTS, createProgress } from '@psv/shared';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { usePrefsStore } from '@/store/prefs';
import { useProgressStore } from '@/store/progress';
import { useSessionStore } from '@/store/session';
import { Collection } from './Collection';

describe('Collection', () => {
  beforeEach(() => {
    localStorage.clear();
    usePrefsStore.setState({ showBiteMarks: true });
    useProgressStore.setState({
      progress: {
        ...createProgress('p1', '테스터', 'female', 1),
        biteMarks: ['leftArm', 'neck', 'rightLeg'],
      },
    });
    useSessionStore.setState({ screen: 'collection', closetFrom: 'sandbox' });
  });
  afterEach(cleanup);

  test('수집 현황과 다섯 칸을 보인다', () => {
    render(<Collection />);
    expect(screen.getByLabelText('다섯 곳 중 3곳').textContent).toBe('3/5');
    const cards = document.querySelectorAll('[data-part]');
    expect(cards).toHaveLength(BODY_PARTS.length);
    expect([...cards].map((c) => c.getAttribute('data-got'))).toEqual([
      'true',
      'false',
      'false',
      'true',
      'true',
    ]);
  });

  test('얻은 부위는 이름을, 못 얻은 부위는 힌트를 보인다', () => {
    render(<Collection />);
    expect(screen.getByText('왼팔')).toBeTruthy();
    expect(screen.queryByText('오른팔')).toBeNull();
    expect(screen.getAllByText('반팔을 입고 이장님 기분이 나쁜 날 만지면…')).toHaveLength(1);
    expect(screen.getByText('반바지나 치마를 입고 이장님 기분이 나쁜 날 만지면…')).toBeTruthy();
    expect(screen.queryByText('브이넥')).toBeNull();
  });

  test('목을 못 얻었으면 브이넥 힌트를 보인다', () => {
    useProgressStore.setState({ progress: createProgress('p1', '테스터', 'male', 1) });
    render(<Collection />);
    expect(screen.getByText('브이넥')).toBeTruthy();
    expect(screen.getByLabelText('다섯 곳 중 0곳').textContent).toBe('0/5');
  });

  test('자국 보이기 스위치가 설정 저장소를 바꾼다', async () => {
    const user = userEvent.setup();
    render(<Collection />);
    const toggle = screen.getByRole('switch', { name: '내 캐릭터에 자국 보이기' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    await user.click(toggle);
    expect(usePrefsStore.getState().showBiteMarks).toBe(false);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    await user.click(toggle);
    expect(usePrefsStore.getState().showBiteMarks).toBe(true);
  });

  test('닫으면 연 화면으로 돌아간다', async () => {
    const user = userEvent.setup();
    render(<Collection />);
    await user.click(screen.getByRole('button', { name: '닫기' }));
    expect(useSessionStore.getState().screen).toBe('sandbox');
  });
});
