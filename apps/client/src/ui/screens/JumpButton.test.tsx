// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { installMultiTouchTap } from '@/platform/multiTouchTap';
import { EMPTY_STATUS } from '@/render/sandbox/sandboxRules';
import { useCatStore } from '@/store/cat';
import { useSandboxHud } from '@/store/hud';
import { pressJump, useRoomStore } from '@/store/room';
import { JumpButton } from './JumpButton';

vi.mock('@/store/room', async (original) => ({ ...(await original()), pressJump: vi.fn() }));

const button = () => screen.getByRole<HTMLButtonElement>('button', { name: '점프' });
let offTap: () => void;

beforeEach(() => {
  offTap = installMultiTouchTap();
  vi.mocked(pressJump).mockClear();
  HTMLElement.prototype.setPointerCapture = vi.fn();
  document.elementFromPoint = () => button();
  useSandboxHud.setState({ scene: 'ready', menuOpen: false });
  useRoomStore.setState({ status: 'connected' });
  useCatStore.setState({ status: { ...EMPTY_STATUS, jump: 'hop' } });
  render(<JumpButton />);
});
afterEach(() => {
  offTap();
  cleanup();
});

test('닿는 순간 한 번만 뛴다. 조이스틱을 쥔 채 눌러 대신 난 click은 세지 않는다', () => {
  const finger = { bubbles: true, button: 0, pointerId: 2, pointerType: 'touch', isPrimary: false };
  fireEvent(button(), new PointerEvent('pointerdown', finger));
  expect(pressJump).toHaveBeenCalledTimes(1);
  const click = vi.fn();
  button().addEventListener('click', click);
  fireEvent(button(), new PointerEvent('pointerup', finger));
  expect(click).toHaveBeenCalledTimes(1);
  expect(pressJump).toHaveBeenCalledTimes(1);
  // 보조 기술의 누름
  fireEvent.click(button(), { detail: 0 });
  expect(pressJump).toHaveBeenCalledTimes(2);
});

test('못 누르면 흐리고, 앉아 있으면 눌러 일어날 수 있고, 메뉴가 덮으면 사라진다', () => {
  act(() => useCatStore.setState({ status: { ...EMPTY_STATUS, jump: null } }));
  expect(button().disabled).toBe(true);
  act(() => useCatStore.setState({ status: { ...EMPTY_STATUS, seated: true, jump: 'stand' } }));
  expect(button().disabled).toBe(false);
  fireEvent.click(button(), { detail: 0 });
  expect(pressJump).toHaveBeenCalledTimes(1);
  act(() => useSandboxHud.setState({ menuOpen: true }));
  expect(screen.queryByRole('button', { name: '점프' })).toBeNull();
});
