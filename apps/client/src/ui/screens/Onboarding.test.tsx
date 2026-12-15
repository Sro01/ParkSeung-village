import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { loadProgress } from '@/persistence/localProgress';
import { useProgressStore } from '@/store/progress';
import { useSessionStore } from '@/store/session';
import { Onboarding } from './Onboarding';

vi.mock('@/net/api', () => ({
  api: {
    backupProgress: vi.fn(() => Promise.resolve({ ok: true, data: true })),
    sendBackupKeepalive: vi.fn(),
  },
}));

describe('온보딩', () => {
  beforeEach(() => {
    localStorage.clear();
    useProgressStore.setState({ progress: null });
    useSessionStore.setState({ screen: 'onboarding' });
  });
  afterEach(cleanup);

  test('금칙어 닉네임이면 시작할 수 없고 오류 문구가 보인다', async () => {
    const user = userEvent.setup();
    render(<Onboarding />);
    await user.type(screen.getByLabelText('닉네임'), '병 신');
    await user.click(screen.getByRole('button', { name: '여자' }));
    expect(screen.getByRole('alert').textContent).toContain('쓸 수 없는 말');
    const start = screen.getByRole<HTMLButtonElement>('button', { name: '시작하기' });
    expect(start.disabled).toBe(true);
    await user.click(start);
    expect(useProgressStore.getState().progress).toBe(null);
    expect(useSessionStore.getState().screen).toBe('onboarding');
  });

  test('너무 짧은 닉네임은 길이 안내', async () => {
    const user = userEvent.setup();
    render(<Onboarding />);
    await user.type(screen.getByLabelText('닉네임'), '가');
    expect(screen.getByRole('alert').textContent).toContain('2~10자');
  });

  test('정상 입력이면 진행을 만들어 저장하고 로비로 간다', async () => {
    const user = userEvent.setup();
    render(<Onboarding />);
    await user.type(screen.getByLabelText('닉네임'), '  고양이집사 ');
    await user.click(screen.getByRole('button', { name: '남자' }));
    expect(screen.getByRole('button', { name: '남자' }).getAttribute('aria-pressed')).toBe('true');
    await user.click(screen.getByRole('button', { name: '시작하기' }));
    const progress = useProgressStore.getState().progress;
    expect(progress?.nickname).toBe('고양이집사');
    expect(progress?.gender).toBe('male');
    expect(progress?.playerId).toMatch(/^[0-9a-f-]{36}$/);
    expect(loadProgress()).toEqual(progress);
    expect(useSessionStore.getState().screen).toBe('lobby');
  });
});
