import { MINIGAMES } from '@psv/shared';
import { Fish, Home, RotateCcw, Trophy } from 'lucide-react';
import { useState } from 'react';
import type { RankingScope } from '@/net/api';
import { useProgressStore } from '@/store/progress';
import { useSessionStore, type MinigameOutcome } from '@/store/session';
import { GameButton } from '@/ui/components/GameButton';
import { Panel } from '@/ui/components/Panel';
import { Tabs, TabsList, TabsTrigger } from '@/ui/shadcn/tabs';
import { formatScore, RankingList } from './Rankings';

const SUBMIT_TEXT: Record<MinigameOutcome['submit'], string | null> = {
  sending: '기록을 보내는 중…',
  accepted: null,
  rejected: '기록이 인정되지 않았어요',
  offline: '서버에 연결하지 못해 기록은 이 기기에만 남았어요',
};

export function MinigameResult() {
  const outcome = useSessionStore((s) => s.lastOutcome);
  const startMinigame = useSessionStore((s) => s.startMinigame);
  const leave = useSessionStore((s) => s.leaveMinigame);
  const best = useProgressStore((s) => (outcome ? s.progress?.bestScores[outcome.id] : undefined));
  const [scope, setScope] = useState<RankingScope>('global');

  if (!outcome) return null;
  const { id, score, submit } = outcome;
  const settled = submit === 'accepted' || submit === 'offline';
  const note = SUBMIT_TEXT[submit];

  return (
    <div className="flex h-full items-center justify-center gap-3 p-3 pt-6">
      <Panel
        title={MINIGAMES[id].name}
        className="h-full w-[min(20rem,48%)] items-center justify-between"
      >
        <div className="flex flex-col items-center gap-1">
          <p className="text-base text-ink/70">이번 기록</p>
          <p data-testid="result-score" className="text-5xl font-black tabular-nums">
            {formatScore(id, score)}
          </p>
          {settled && outcome.newRecord && (
            <p className="rounded-game border-3 border-ink bg-accent px-3 text-lg font-black">
              신기록!
            </p>
          )}
        </div>
        <dl className="grid w-full grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 text-lg">
          <dt className="flex items-center gap-1 text-ink/70">
            <Trophy className="size-5" aria-hidden />내 최고
          </dt>
          <dd className="text-right font-black tabular-nums">
            {best === undefined ? '-' : formatScore(id, best)}
          </dd>
          <dt className="flex items-center gap-1 text-ink/70">
            <Fish className="size-5" aria-hidden />
            북어
          </dt>
          <dd className="text-right font-black tabular-nums">
            {settled ? `+${outcome.bugeo}` : '-'}
          </dd>
        </dl>
        {note && (
          <p role="status" className="text-center text-sm text-ink/80">
            {note}
          </p>
        )}
        <div data-ui className="flex w-full gap-2">
          <GameButton className="flex-1 px-2" onClick={() => startMinigame(id)}>
            <RotateCcw aria-hidden />한 판 더
          </GameButton>
          <GameButton variant="secondary" className="flex-1 px-2" onClick={leave}>
            <Home aria-hidden />
            마을로
          </GameButton>
        </div>
      </Panel>

      <Panel title="랭킹" className="h-full min-h-0 flex-1 gap-2">
        <Tabs value={scope} onValueChange={(v) => setScope(v === 'friends' ? 'friends' : 'global')}>
          <TabsList aria-label="범위">
            <TabsTrigger value="global">전체</TabsTrigger>
            <TabsTrigger value="friends">친구</TabsTrigger>
          </TabsList>
        </Tabs>
        <RankingList game={id} scope={scope} limit={5} className="min-h-0 flex-1" />
      </Panel>
    </div>
  );
}
