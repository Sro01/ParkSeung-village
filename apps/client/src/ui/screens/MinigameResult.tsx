import { MINIGAMES, VILLAGE_REVEAL_PLAYS, type MinigameId } from '@psv/shared';
import { Home, RotateCcw, Trophy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { coinChime } from '@/audio/audio';
import type { RankingScope } from '@/net/api';
import { useProgressStore } from '@/store/progress';
import { useSessionStore, type MinigameOutcome } from '@/store/session';
import { josaIGa } from '@/text/josa';
import { cn } from '@/ui/cn';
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

/** 이번 판의 씅코인과 지급 기준 3칸. ✓는 이번에 받은 개수의 칸 하나에만 단다(칸을 더해 받는 것이 아니다) */
function CoinResult({ id, coin }: { id: MinigameId; coin: number | null }) {
  const { coinTiers, higherIsBetter } = MINIGAMES[id];
  return (
    <div className="flex flex-col gap-0.5 px-1">
      <p data-testid="result-coin" className="text-title font-extrabold tabular-nums">
        🪙{' '}
        <span
          className={cn(
            'inline-block',
            coin !== null && coin > 0 && 'animate-coin-pop text-good motion-reduce:animate-none',
          )}
        >
          {coin === null ? '-' : `+${coin}`}
        </span>
      </p>
      <ul aria-label="씅코인 기준" className="flex flex-wrap gap-x-1 text-caption text-fg-dim">
        {coinTiers.map((tier, i) => (
          <li key={tier.coin} className="flex gap-x-1 whitespace-nowrap">
            {i > 0 && <span aria-hidden>·</span>}
            <span className={cn(tier.coin === coin && 'font-extrabold text-good')}>
              {formatScore(id, tier.score)}
              {higherIsBetter ? '' : ' 이내'} {tier.coin}개{tier.coin === coin && ' ✓'}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 결과: 왼쪽 이번 점수·보상·버튼, 오른쪽 랭킹 요약. 주 행동은 "마을로" */
export function MinigameResult() {
  const outcome = useSessionStore((s) => s.lastOutcome);
  const startMinigame = useSessionStore((s) => s.startMinigame);
  const leave = useSessionStore((s) => s.leaveMinigame);
  const best = useProgressStore((s) => (outcome ? s.progress?.bestScores[outcome.id] : undefined));
  const [scope, setScope] = useState<RankingScope>('global');
  const coin = outcome?.coin ?? 0;
  useEffect(() => {
    if (coin > 0) coinChime();
  }, [coin]);

  if (!outcome) return null;
  const { id, score, submit } = outcome;
  const settled = submit === 'accepted' || submit === 'offline';
  const note = SUBMIT_TEXT[submit];
  const village = villageNote(outcome);

  return (
    <div className="flex h-full items-center justify-center p-(--edge)">
      <div className="flex h-full max-h-[26rem] w-full max-w-3xl gap-3">
        {/* 주소창이 보이는 가로 폰(높이 335px)에서도 버튼이 판 안에 들어가게 여백을 줄인다 */}
        <Panel className="h-full w-[min(19rem,46%)] shrink-0 justify-between gap-1.5 p-3">
          <div className="flex flex-col gap-1">
            <SectionTitle className="pt-0">{MINIGAMES[id].name} · 이번 기록</SectionTitle>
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
          <CoinResult id={id} coin={settled ? outcome.coin : null} />
          <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 text-body">
            <dt className="flex items-center gap-1.5 text-fg-dim [&_svg]:size-4">
              <Trophy aria-hidden />내 최고
            </dt>
            <dd className="text-right font-extrabold tabular-nums">
              {best === undefined ? '-' : formatScore(id, best)}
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
