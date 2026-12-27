// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { EMPTY_STATUS } from '@/render/sandbox/sandboxRules';
import { useCatStore } from '@/store/cat';
import { useSandboxHud } from '@/store/hud';
import { useRoomStore } from '@/store/room';
import { SitButton } from './SitButton';

const button = (name: string) => screen.queryByRole<HTMLButtonElement>('button', { name });
const status = (patch: object) =>
  act(() => useCatStore.setState({ status: { ...EMPTY_STATUS, ...patch } }));

beforeEach(() => {
  useSandboxHud.setState({ scene: 'ready', menuOpen: false });
  useRoomStore.setState({ status: 'connected' });
  render(<SitButton />);
});
afterEach(cleanup);

test('늘 있고, 앉을 수 없으면 흐리고, 앉아 있으면 "일어나기"가 된다. 메뉴가 덮으면 내린다', () => {
  status({});
  expect(button('바닥에 앉기')?.disabled).toBe(true);
  status({ canSit: true });
  expect(button('바닥에 앉기')?.disabled).toBe(false);
  status({ seated: true });
  expect(button('일어나기')?.disabled).toBe(false);
  act(() => useSandboxHud.setState({ menuOpen: true }));
  expect(button('일어나기')).toBeNull();
});
