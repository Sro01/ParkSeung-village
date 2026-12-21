import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { useSandboxHud } from '@/store/hud';
import type * as roomStore from '@/store/room';
import { RevealOverlay } from './RevealOverlay';

const skip = vi.hoisted(() => vi.fn());
vi.mock('@/store/room', async (importOriginal) => ({
  ...(await importOriginal<typeof roomStore>()),
  skipReveal: skip,
}));

describe('RevealOverlay', () => {
  afterEach(() => {
    cleanup();
    useSandboxHud.setState({ reveal: null });
  });

  test('연출이 아니면 그리지 않는다', () => {
    render(<RevealOverlay />);
    expect(screen.queryByTestId('reveal-overlay')).toBeNull();
  });

  test('단계마다 자막: 뜸 → 제목 → 작은 글씨', () => {
    useSandboxHud.setState({ reveal: { phase: 'hint', canSkip: false } });
    const { rerender } = render(<RevealOverlay />);
    expect(screen.getByRole('status').textContent).toBe('사실…');
    useSandboxHud.setState({ reveal: { phase: 'title', canSkip: true } });
    rerender(<RevealOverlay />);
    expect(screen.getByRole('status').textContent).toBe('사실 마을도 아님.');
    useSandboxHud.setState({ reveal: { phase: 'subtitle', canSkip: true } });
    rerender(<RevealOverlay />);
    expect(screen.getByRole('status').textContent).toBe(
      '사실 마을도 아님.아파트 101동 앞마당이었다',
    );
  });

  test('건너뛰기는 3초 뒤(canSkip)부터', async () => {
    useSandboxHud.setState({ reveal: { phase: 'hint', canSkip: false } });
    const { rerender } = render(<RevealOverlay />);
    expect(screen.queryByRole('button', { name: '건너뛰기' })).toBeNull();
    useSandboxHud.setState({ reveal: { phase: 'hint', canSkip: true } });
    rerender(<RevealOverlay />);
    await userEvent.setup().click(screen.getByRole('button', { name: '건너뛰기' }));
    expect(skip).toHaveBeenCalledTimes(1);
  });
});
