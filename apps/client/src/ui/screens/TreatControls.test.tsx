import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { EMPTY_STATUS } from '@/render/sandbox/sandboxRules';
import { useCatStore } from '@/store/cat';
import { useSandboxHud } from '@/store/hud';
import { useRoomStore } from '@/store/room';
import { drawRoast } from '@/store/treats';
import { TreatControls } from './TreatControls';

const names = () => screen.queryAllByRole('button').map((b) => b.getAttribute('aria-label'));
const hold = (treat: '' | 'marshmallow' | 'cocoa') =>
  act(() => useCatStore.setState({ status: { ...EMPTY_STATUS, treat } }));

beforeEach(() => {
  useSandboxHud.setState({ scene: 'ready', menuOpen: false });
  useRoomStore.setState({ status: 'connected' });
  render(<TreatControls />);
});
afterEach(cleanup);

test('든 간식에 맞는 버튼 하나만 뜨고, 굽기 게이지는 마시멜로에만 있다', () => {
  hold('');
  expect(names()).toEqual([]);
  hold('marshmallow');
  expect(names()).toEqual(['마시멜로 먹기']);
  drawRoast(60);
  expect(screen.getByText('노릇노릇!')).toBeTruthy();
  hold('cocoa');
  expect(names()).toEqual(['핫초코 마시기']);
  expect(screen.queryByText('노릇노릇!')).toBeNull();
  act(() => useSandboxHud.setState({ menuOpen: true }));
  expect(names()).toEqual([]);
});
