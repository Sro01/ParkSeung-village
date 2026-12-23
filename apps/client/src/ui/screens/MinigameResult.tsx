import { MINIGAMES, VILLAGE_REVEAL_PLAYS } from '@psv/shared';
import { Coins, Home, RotateCcw, Trophy } from 'lucide-react';
import { useState } from 'react';
import type { RankingScope } from '@/net/api';
import { useProgressStore } from '@/store/progress';
import { useSessionStore, type MinigameOutcome } from '@/store/session';
import { josaIGa } from '@/text/josa';
import { GameButton } from '@/ui/components/GameButton';
import { Panel } from '@/ui/components/Panel';
import { SectionTitle } from '@/ui/components/SectionTitle';
import { Tabs, TabsList, TabsTrigger } from '@/ui/shadcn/tabs';
import { formatScore, RankingList } from './Rankings';

const SUBMIT_TEXT: Record<MinigameOutcome['submit'], string | null> = {
  sending: '기록을 보내는 중…',
  accepted: null,
  rejected: '기록이 인정되지 않았어요',
  offline: '서버에 연결하지 못해 기록은 이 기기에만 남았어요',
};

/** 이번 판이 마을에 쌓인 결과 한 줄. 서버가 정산한 판에만 있다(오프라인이면 어느 마을에 쌓였는지 모른다) */
function villageNote(outcome: MinigameOutcome): string | null {
  if (outcome.submit !== 'accepted') return null;
  const { village } = outcome;
  // 마을 코드를 보냈는데 서버가 쌓지 않았으면(구성원 아님 등) 마을이 있는 사람에게 틀린 안내라 숨긴다
  if (!village) return outcome.villageCodeSent ? null : '친구 마을을 만들면 판마다 마을이 꾸며져요';
  if (village.decorationName === null) return `${village.code} 마을 발전도 +1`;
  const { code, decorationName, plays } = village;
  return `${code} 마을에 ${decorationName}${josaIGa(decorationName)} 생겼어요 (${plays}/${VILLAGE_REVEAL_PLAYS})`;
}

/** 결과: 왼쪽 이번 점수·보상·버튼, 오른쪽 랭킹 요약. 주 행동은 "마을로" */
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
  const village = villageNote(outcome);

  return (
    <div className="flex h-full items-center justify-center p-(--edge)">
      <div className="flex h-full max-h-[26rem] w-full max-w-3xl gap-3">
        <Panel className="h-full w-[min(19rem,46%)] shrink-0 justify-between gap-2">
          <div className="flex flex-col gap-1">
            <SectionTitle>{MINIGAMES[id].name} · 이번 기록</SectionTitle>
            <div className="flex flex-wrap items-center gap-x-2">
              <p data-testid="result-score" className="text-display font-extrabold tabular-nums">
                {formatScore(id, score)}
              </p>
              {settled && outcome.newRecord && (
                <span className="rounded-ui bg-good/20 px-2 text-body font-extrabold text-good">
                  신기록!
                </span>
              )}
            </div>
          </div>
          <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 text-body">
            <dt className="flex items-center gap-1.5 text-fg-dim [&_svg]:size-4">
              <Trophy aria-hidden />내 최고
            </dt>
            <dd className="text-right font-extrabold tabular-nums">
              {best === undefined ? '-' : formatScore(id, best)}
            </dd>
            <dt className="flex items-center gap-1.5 text-fg-dim [&_svg]:size-4">
              <Coins aria-hidden />
              씅코인
            </dt>
            <dd className="text-right font-extrabold text-good tabular-nums">
              {settled ? `+${outcome.coin}` : '-'}
            </dd>
          </dl>
          {village && (
            <p data-testid="result-village" className="text-center text-caption break-keep text-fg">
              {village}
            </p>
          )}
          {note && (
            <p role="status" className="text-center text-caption text-fg-dim">
              {note}
            </p>
          )}
          <div data-ui className="flex flex-col gap-2">
            <GameButton onClick={leave}>
              <Home aria-hidden />
              마을로
            </GameButton>
            <GameButton variant="secondary" onClick={() => startMinigame(id)}>
              <RotateCcw aria-hidden />한 판 더
            </GameButton>
          </div>
        </Panel>

        <Panel className="h-full min-h-0 min-w-0 flex-1 gap-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-title font-extrabold">랭킹</h2>
            <Tabs
              value={scope}
              onValueChange={(v) => setScope(v === 'friends' ? 'friends' : 'global')}
            >
              <TabsList aria-label="범위">
                <TabsTrigger value="global">전체</TabsTrigger>
                <TabsTrigger value="friends">친구</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
          <RankingList game={id} scope={scope} limit={4} className="min-h-0 flex-1" />
        </Panel>
      </div>
    </div>
  );
}
