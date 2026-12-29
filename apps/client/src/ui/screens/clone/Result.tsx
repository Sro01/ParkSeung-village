import type { CloneResultWay } from '@psv/shared';
import { Home, RotateCcw } from 'lucide-react';
import { useEffect } from 'react';
import { coinChime } from '@/audio/audio';
import { cloneAgain, leaveClone, useCloneStore } from '@/store/clone';
import { cn } from '@/ui/cn';
import { GameButton } from '@/ui/components/GameButton';
import { Panel } from '@/ui/components/Panel';

const WAYS: Record<CloneResultWay, string> = {
  last: '마지막까지 남았어요',
  bugeo: '네 구석 북어를 다 먹었어요',
  timeout: '시간이 다 돼서, 북어를 더 챙긴 쪽이 이겼어요',
  draw: '북어 수까지 같아요. 이번 판은 승수가 없어요',
};

/** 판의 결과 카드. 뒤의 장면 위에 덮는다 */
export function CloneResultCard() {
  const result = useCloneStore((s) => s.result);
  const selfId = useCloneStore((s) => s.selfId);
  const paid = result && result.coin > 0 ? result.matchId : null;
  useEffect(() => {
    if (paid) coinChime();
  }, [paid]);

  if (!result) return null;
  const { winner, way, coin, players } = result;
  const champion = players.find((p) => p.member === winner);
  return (
    <div
      data-testid="clone-result"
      className="pointer-events-auto flex h-full items-center justify-center bg-scrim p-(--edge)"
    >
      <div className="flex h-full max-h-80 w-full max-w-2xl gap-2">
        <Panel className="w-1/2 min-w-0 justify-between gap-2 p-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-display font-extrabold break-keep">
              {champion ? `🏆 ${champion.nickname} 승리!` : '무승부!'}
            </h2>
            <p className="text-body break-keep text-fg-dim">{WAYS[way]}</p>
          </div>
          {coin > 0 && (
            <p data-testid="clone-coin" className="text-title font-extrabold">
              🪙{' '}
              <span className="inline-block animate-coin-pop text-good motion-reduce:animate-none">
                +{coin}
              </span>
            </p>
          )}
          <div className="flex flex-col gap-2">
            <GameButton onClick={cloneAgain}>
              <RotateCcw aria-hidden />한 판 더
            </GameButton>
            <GameButton variant="secondary" onClick={() => void leaveClone()}>
              <Home aria-hidden />
              마을로
            </GameButton>
          </div>
        </Panel>
        <Panel title="누적 승수" className="min-h-0 min-w-0 flex-1 gap-2 p-3">
          <ol
            aria-label="누적 승수"
            className="flex min-h-0 flex-1 touch-pan-y flex-col gap-1 overflow-y-auto overscroll-contain"
          >
            {[...players]
              .sort((a, b) => b.wins - a.wins)
              .map((p) => (
                <li
                  key={p.member}
                  className={cn(
                    'flex min-h-9 shrink-0 items-center gap-2 rounded-ui px-3 text-body',
                    p.member === winner ? 'border border-accent/60 bg-accent/15' : 'bg-panel-item',
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">
                    {p.nickname}
                    {p.member === selfId && (
                      <span className="ml-2 text-caption font-extrabold text-accent">나</span>
                    )}
                  </span>
                  <span className="shrink-0 font-extrabold tabular-nums">{p.wins}승</span>
                </li>
              ))}
          </ol>
        </Panel>
      </div>
    </div>
  );
}
