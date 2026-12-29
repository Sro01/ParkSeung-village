import type { RankedGameId } from '@psv/shared';
import { create } from 'zustand';
import { api, type RankingPeriod, type RankingScope, type Rankings } from '@/net/api';
import { useProgressStore } from './progress';

export type RankingSlot =
  { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: Rankings };

interface RankingsState {
  slots: Partial<Record<string, RankingSlot>>;
}

export const useRankingsStore = create<RankingsState>()(() => ({ slots: {} }));

export function rankingKey(game: RankedGameId, scope: RankingScope, period: RankingPeriod): string {
  return `${game}:${scope}:${period}`;
}

/** 랭킹을 불러온다. 이미 받았거나 받는 중이면 force일 때만 다시 받는다(받는 동안 이전 목록을 그대로 보여 준다) */
export function loadRankings(
  game: RankedGameId,
  scope: RankingScope,
  period: RankingPeriod = 'all',
  force = false,
): void {
  const key = rankingKey(game, scope, period);
  const slot = useRankingsStore.getState().slots[key];
  if (slot && slot.status !== 'error' && !force) return;
  const put = (next: RankingSlot) =>
    useRankingsStore.setState((s) => ({ slots: { ...s.slots, [key]: next } }));
  const playerId = useProgressStore.getState().progress?.playerId;
  if (!playerId) {
    put({ status: 'error' });
    return;
  }
  if (slot?.status !== 'ready') put({ status: 'loading' });
  void api.getRankings(game, scope, playerId, period).then((res) => {
    if (res.ok) put({ status: 'ready', data: res.data });
    else if (useRankingsStore.getState().slots[key]?.status !== 'ready') put({ status: 'error' });
  });
}

/** 점수를 낸 뒤: 이 게임의 이미 받아 둔 목록을 모두 새로 받는다 */
export function refreshRankings(game: RankedGameId): void {
  for (const key of Object.keys(useRankingsStore.getState().slots)) {
    const [g, scope, period] = key.split(':') as [RankedGameId, RankingScope, RankingPeriod];
    if (g === game) loadRankings(g, scope, period, true);
  }
}
