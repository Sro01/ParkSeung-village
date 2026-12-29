import { createProgress } from '@psv/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useProgressStore } from '@/store/progress';
import { useRankingsStore } from '@/store/rankings';
import { Rankings } from './Rankings';

beforeEach(() => {
  useRankingsStore.setState({ slots: {} });
  useProgressStore.setState({ progress: createProgress('me00-1', '집사', 'female', 1) });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('분신 씅질이 탭: 누적 승수를 "승"으로 보이고 기간 탭이 없다', async () => {
  const fetchMock = vi.fn((url: string) => {
    const entries = url.includes('/cloneSeungjil?')
      ? [{ nickname: '집사', playerId: 'me00', score: 3, rank: 1 }]
      : [];
    return Promise.resolve(new Response(JSON.stringify({ entries, me: entries[0] })));
  });
  vi.stubGlobal('fetch', fetchMock);
  render(<Rankings />);
  const pick = (name: string) => fireEvent.mouseDown(screen.getByRole('tab', { name }));

  pick('씅질이 찾기');
  pick('오늘');
  pick('분신 씅질이');
  expect(await screen.findByText('3승')).toBeTruthy();
  expect(screen.queryByRole('tab', { name: '오늘' })).toBeNull();
  pick('친구');
  expect(await screen.findByRole('list', { name: '분신 씅질이 친구 랭킹' })).toBeTruthy();
  const asked = fetchMock.mock.calls.map(([url]) => url).filter((u) => u.includes('cloneSeungjil'));
  expect(asked.map((u) => new URL(u).search)).toEqual([
    '?scope=global&playerId=me00-1',
    '?scope=friends&playerId=me00-1',
  ]);
});
