import { RANKED_GAME_IDS, RANKED_GAMES, type RankedGameId } from '@psv/shared';
import { X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { RankingEntry, RankingPeriod, RankingScope } from '@/net/api';
import { loadRankings, rankingKey, useRankingsStore } from '@/store/rankings';
import { useSessionStore } from '@/store/session';
import { cn } from '@/ui/cn';
import { GameButton } from '@/ui/components/GameButton';
import { IconButton } from '@/ui/components/IconButton';
import { Panel } from '@/ui/components/Panel';
import { Tabs, TabsList, TabsTrigger } from '@/ui/shadcn/tabs';

const SCOPE_LABEL: Record<RankingScope, string> = { global: '전체', friends: '친구' };

export function formatScore(game: RankedGameId, score: number): string {
  const text = Number.isInteger(score) ? String(score) : score.toFixed(2);
  return `${text}${RANKED_GAMES[game].scoreUnit}`;
}

function isRankedGameId(v: string): v is RankedGameId {
  return (RANKED_GAME_IDS as readonly string[]).includes(v);
}

function isScope(v: string): v is RankingScope {
  return v === 'global' || v === 'friends';
}

/** 랭킹 화면: 게임 4종 × 전체/친구, 씅질이 찾기만 누적/오늘 */
export function Rankings() {
  const close = useSessionStore((s) => s.closeRankings);
  const [game, setGame] = useState<RankedGameId>('flee366');
  const [scope, setScope] = useState<RankingScope>('global');
  const [today, setToday] = useState(false);
  const period: RankingPeriod = game === 'findSeungjil' && today ? 'today' : 'all';

  return (
    <div className="flex h-full items-stretch justify-center p-(--edge)">
      <Panel data-ui className="min-h-0 w-full max-w-3xl gap-2 p-3">
        {/* 좁은 폰에서 탭이 두 줄이 되어도 닫기 버튼은 제자리에 둔다 */}
        <div className="flex items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="text-title font-extrabold">랭킹</h2>
            <Tabs value={game} onValueChange={(v) => isRankedGameId(v) && setGame(v)}>
              <TabsList aria-label="게임">
                {RANKED_GAME_IDS.map((id) => (
                  <TabsTrigger key={id} value={id} className="px-3">
                    {RANKED_GAMES[id].name}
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
          <IconButton label="닫기" variant="ghost" onClick={close} className="mt-1">
            <X aria-hidden />
          </IconButton>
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
  game: RankedGameId;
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
      aria-label={`${RANKED_GAMES[game].name} ${SCOPE_LABEL[scope]} 랭킹`}
      className={cn(
        'flex flex-col gap-1 overflow-y-auto overscroll-contain touch-pan-y',
        className,
      )}
    >
      {shown.map((e) => (
        <Row key={`${e.rank}-${e.playerId}-${e.nickname}`} game={game} entry={e} me={isMe(e)} />
      ))}
      {me && !meShown && (
        <>
          <li aria-hidden className="text-center leading-none text-fg-mute">
            ⋮
          </li>
          <Row game={game} entry={me} me />
        </>
      )}
    </ol>
  );
}

function Row({ game, entry, me }: { game: RankedGameId; entry: RankingEntry; me: boolean }) {
  return (
    <li
      data-me={me || undefined}
      className={cn(
        'flex min-h-10 items-center gap-3 rounded-ui px-3 text-body',
        me ? 'border border-accent/60 bg-accent/15' : 'bg-panel-item',
      )}
    >
      <span className="w-8 shrink-0 text-right font-extrabold tabular-nums">{entry.rank}</span>
      <span className="min-w-0 flex-1 truncate font-semibold">
        {entry.nickname}
        {/* 같은 닉네임을 구분하는 기기 꼬리표(서버가 앞 4자리만 준다) */}
        <span className="ml-1 text-caption font-medium text-fg-mute">#{entry.playerId}</span>
        {me && <span className="ml-2 text-caption font-extrabold text-accent">나</span>}
      </span>
      <span className="shrink-0 font-extrabold tabular-nums">{formatScore(game, entry.score)}</span>
    </li>
  );
}

function Notice({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      role="status"
      className={cn(
        'flex flex-col items-center justify-center gap-2 py-4 text-body text-fg-dim',
        className,
      )}
    >
      {children}
    </div>
  );
}
