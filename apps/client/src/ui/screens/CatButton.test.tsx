import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type * as catStore from '@/store/cat';
import { useCatStore } from '@/store/cat';
import { EMPTY_STATUS } from '@/store/catFlow';
import { useSandboxHud } from '@/store/hud';
import { useRoomStore } from '@/store/roomState';
import { CatButton } from './CatButton';

const press = vi.hoisted(() => vi.fn());
vi.mock('@/store/cat', async (importOriginal) => ({
  ...(await importOriginal<typeof catStore>()),
  pressCatButton: press,
}));

const MENU = { kind: 'menu', label: '씅질이', disabled: false, hint: null } as const;
const button = () => screen.queryByRole<HTMLButtonElement>('button');

beforeEach(() => {
  press.mockClear();
  useSandboxHud.setState({ scene: 'ready', action: null });
  useRoomStore.setState({ status: 'connected' });
  useCatStore.setState({
    catAction: null,
    pending: null,
    menuOpen: false,
    patMash: null,
    status: EMPTY_STATUS,
  });
});
afterEach(cleanup);

test('할 일이 있을 때만 뜨고, 메뉴가 열리면 내린다', async () => {
  render(<CatButton />);
  expect(button()).toBeNull();
  act(() => useCatStore.setState({ catAction: MENU }));
  expect(button()?.getAttribute('aria-label')).toBe('씅질이');
  await userEvent.setup().click(button() as HTMLElement);
  expect(press).toHaveBeenCalledTimes(1);
  act(() => useCatStore.setState({ menuOpen: true }));
  expect(button()).toBeNull();
});

test('부른 씅질이가 오는 동안에는 멀리 있어도 기다림을 알리고 누를 수 없다', () => {
  useCatStore.setState({ pending: 'pat' });
  render(<CatButton />);
  expect(button()?.disabled).toBe(true);
  expect(screen.getByRole('status').textContent).toBe('이장님이 오는 중…');
});

test('북어를 드릴 수 없으면 막고 까닭을 보인다. 쫓길 때 답을 기다리는 동안에는 까닭 없이 막기만 한다', () => {
  const status = { ...EMPTY_STATUS, chased: true };
  const give = { kind: 'giveBugeo', label: '북어 드리기' } as const;
  useCatStore.setState({ status, catAction: { ...give, disabled: true, hint: '북어가 없어요…' } });
  render(<CatButton />);
  expect(button()?.disabled).toBe(true);
  expect(screen.getByRole('status').textContent).toBe('북어가 없어요…');
  act(() =>
    useCatStore.setState({
      catAction: { ...give, disabled: false, hint: null },
      pending: 'giveBugeo',
    }),
  );
  expect(button()?.getAttribute('aria-label')).toBe('북어 드리기');
  expect(button()?.disabled).toBe(true);
  expect(screen.queryByRole('status')).toBeNull();
});
