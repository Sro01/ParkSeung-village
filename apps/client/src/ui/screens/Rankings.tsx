import { MINIGAME_IDS, MINIGAMES, type MinigameId } from '@psv/shared';
import { X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { RankingEntry, RankingPeriod, RankingScope } from '@/net/api';
import { loadRankings, rankingKey, useRankingsStore } from '@/store/rankings';
import { useSessionStore } from '@/store/session';
import { cn } from '@/ui/cn';
import { GameButton } from '@/ui/components/GameButton';
import { Panel } from '@/ui/components/Panel';
import { Tabs, TabsList, TabsTrigger } from '@/ui/shadcn/tabs';

const SCOPE_LABEL: Record<RankingScope, string> = { global: '전체', friends: '친구' };

export function formatScore(game: MinigameId, score: number): string {
  const text = Number.isInteger(score) ? String(score) : score.toFixed(2);
  return `${text}${MINIGAMES[game].scoreUnit}`;
}

function isMinigameId(v: string): v is MinigameId {
  return (MINIGAME_IDS as readonly string[]).includes(v);
}

function isScope(v: string): v is RankingScope {
  return v === 'global' || v === 'friends';
}

/** 랭킹 화면: 게임 3종 × 전체/친구, 씅질이 찾기는 누적/오늘 */
export function Rankings() {
  const close = useSessionStore((s) => s.closeRankings);
  const [game, setGame] = useState<MinigameId>('flee366');
  const [scope, setScope] = useState<RankingScope>('global');
  const [today, setToday] = useState(false);
  const period: RankingPeriod = game === 'findSeungjil' && today ? 'today' : 'all';

  return (
    <div className="flex h-full items-stretch justify-center p-3 pt-6">
      <Panel title="랭킹" className="w-full max-w-2xl min-h-0 gap-2">
        <div data-ui className="absolute top-2 right-2">
          <GameButton variant="secondary" className="px-3" onClick={close} aria-label="닫기">
            <X aria-hidden />
          </GameButton>
        </div>
        <div className="flex flex-wrap items-center gap-2 pr-14">
          <Tabs value={game} onValueChange={(v) => isMinigameId(v) && setGame(v)}>
            <TabsList aria-label="게임">
              {MINIGAME_IDS.map((id) => (
                <TabsTrigger key={id} value={id} className="px-3">
                  {MINIGAMES[id].name}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <Tabs value={scope} onValueChange={(v) => isScope(v) && setScope(v)}>
            <TabsList aria-label="범위">
              {(['global', 'friends'] as const).map((s) => (
                <TabsTrigger key={s} value={s} className="px-3">
                  {SCOPE_LABEL[s]}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {game === 'findSeungjil' && (
            <Tabs value={today ? 'today' : 'all'} onValueChange={(v) => setToday(v === 'today')}>
              <TabsList aria-label="기간">
                <TabsTrigger value="all" className="px-3">
                  누적
                </TabsTrigger>
                <TabsTrigger value="today" className="px-3">
                  오늘
                </TabsTrigger>
              </TabsList>
            </Tabs>
          )}
        </div>
        <RankingList game={game} scope={scope} period={period} className="min-h-0 flex-1" />
      </Panel>
    </div>
  );
}

/** 랭킹 목록(불러오기·빈 목록·오류 포함). limit을 주면 상위 몇 줄만 보이고 내 순위를 아래에 붙인다 */
export function RankingList({
  game,
  scope,
  period = 'all',
  limit,
  className,
}: {
  game: MinigameId;
  scope: RankingScope;
  period?: RankingPeriod;
  limit?: number;
  className?: string;
}) {
  const key = rankingKey(game, scope, period);
  const slot = useRankingsStore((s) => s.slots[key]);

  useEffect(() => {
    loadRankings(game, scope, period);
  }, [game, scope, period]);

  if (!slot || slot.status === 'loading') {
    return <Notice className={className}>불러오는 중…</Notice>;
  }
  if (slot.status === 'error') {
    return (
      <Notice className={className}>
        랭킹을 불러오지 못했어요
        <GameButton variant="secondary" onClick={() => loadRankings(game, scope, period, true)}>
          다시 시도
        </GameButton>
      </Notice>
    );
  }

  const { entries, me } = slot.data;
  if (entries.length === 0) {
    return (
      <Notice className={className}>
        {scope === 'friends' ? '아직 친구 기록이 없어요' : '아직 기록이 없어요'}
      </Notice>
    );
  }
  const isMe = (e: RankingEntry) =>
    !!me && e.rank === me.rank && e.playerId === me.playerId && e.nickname === me.nickname;
  const shown = limit === undefined ? entries : entries.slice(0, limit);
  const meShown = shown.some(isMe);

  return (
    <ol
      aria-label={`${MINIGAMES[game].name} ${SCOPE_LABEL[scope]} 랭킹`}
      className={cn(
        'flex flex-col gap-1 overflow-y-auto overscroll-contain touch-pan-y pr-1',
        className,
      )}
    >
      {shown.map((e) => (
        <Row key={`${e.rank}-${e.playerId}-${e.nickname}`} game={game} entry={e} me={isMe(e)} />
      ))}
      {me && !meShown && (
        <>
          <li aria-hidden className="text-center leading-none text-ink/50">
            ⋮
          </li>
          <Row game={game} entry={me} me />
        </>
      )}
    </ol>
  );
}

function Row({ game, entry, me }: { game: MinigameId; entry: RankingEntry; me: boolean }) {
  return (
    <li
      data-me={me || undefined}
      className={cn(
        'flex items-center gap-3 rounded-game border-3 px-3 py-1',
        me ? 'border-ink bg-accent' : 'border-transparent bg-paper-deep/50',
      )}
    >
      <span className="w-10 shrink-0 text-right text-lg font-black tabular-nums">{entry.rank}</span>
      <span className="min-w-0 flex-1 truncate text-base font-extrabold">
        {entry.nickname}
        {/* 같은 닉네임을 구분하는 기기 꼬리표(서버가 앞 4자리만 준다) */}
        <span className="ml-1 text-sm font-bold text-ink/50">#{entry.playerId}</span>
        {me && <span className="ml-2 text-sm font-black">나</span>}
      </span>
      <span className="shrink-0 text-lg font-black tabular-nums">
        {formatScore(game, entry.score)}
      </span>
    </li>
  );
}

function Notice({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      role="status"
      className={cn('flex flex-col items-center justify-center gap-2 py-4 text-ink/70', className)}
    >
      {children}
    </div>
  );
}
