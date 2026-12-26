// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { usePrefsStore } from '@/store/prefs';
import { ViewToggle } from './ViewToggle';

afterEach(cleanup);

test('누를 때마다 시점이 바뀌고 이름은 다음에 될 시점이다', () => {
  render(<ViewToggle />);
  fireEvent.click(screen.getByRole('button', { name: '1인칭으로 보기' }));
  expect(usePrefsStore.getState().firstPerson).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '3인칭으로 보기' }));
  expect(usePrefsStore.getState().firstPerson).toBe(false);
});
