import { houseAction } from '@psv/game-core';
import { House, Users } from 'lucide-react';
import { ENTER_MY_HOME, missingCoinHint } from '@/store/catFlow';
import { askClaim, closeHouseWindows, enterResident, useHouseStore } from '@/store/house';
import { useProgressStore } from '@/store/progress';
import { GameButton } from '@/ui/components/GameButton';
import { ListRow } from '@/ui/components/ListRow';
import { Sheet, SheetContent } from '@/ui/components/Sheet';

/** 문패가 둘 이상인 집: 누구네로 들어갈지 고른다. 마을이 다 찼으면 아래에서 같이 살 수 있다 */
export function HouseList() {
  const house = useHouseStore((s) => s.listed);
  return (
    <Sheet open={house !== null} onOpenChange={(open) => !open && closeHouseWindows()}>
      <SheetContent title="누구네로 갈까요?">
        {house !== null && <Residents house={house} />}
      </SheetContent>
    </Sheet>
  );
}

function Residents({ house }: { house: number }) {
  const residents = useHouseStore((s) => s.residents);
  const homeId = useHouseStore((s) => s.homeId);
  const coin = useProgressStore((s) => s.progress?.coin ?? 0);
  const ownedItems = useProgressStore((s) => s.progress?.ownedItems);
  const action = houseAction(residents, homeId, house, { coin, ownedItems: ownedItems ?? [] });
  // 보는 사이 고를 것이 없어지면 저장소가 이 창을 닫는다
  if (action?.kind !== 'list') return null;
  const [first, ...others] = action.residents;
  const mine = first?.homeId === homeId ? first : null;
  const neighbors = mine ? others : action.residents;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 px-2 pt-2">
      {mine && (
        <GameButton size="lg" className="w-full shrink-0" onClick={() => enterResident(homeId)}>
          <House aria-hidden />
          {ENTER_MY_HOME}
          {mine.visitors > 0 && ` · ${mine.visitors}명`}
        </GameButton>
      )}
      <ul
        aria-label="이웃"
        className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain"
      >
        {neighbors.map((r) => (
          <li key={r.homeId}>
            <ListRow
              icon={<House aria-hidden />}
              trailing={r.visitors > 0 ? `${r.visitors}명` : undefined}
              onClick={() => enterResident(r.homeId)}
            >
              {r.nickname}네 집
            </ListRow>
          </li>
        ))}
      </ul>
      {action.join && <JoinButton house={house} {...action.join} />}
    </div>
  );
}

function JoinButton({ house, price, missing }: { house: number; price: number; missing: number }) {
  const waiting = useHouseStore((s) => s.claiming !== null);
  return (
    <div className="flex shrink-0 flex-col gap-1 border-t border-line pt-2">
      {missing > 0 && (
        <p className="text-center text-caption font-semibold text-fg-dim">
          {missingCoinHint(missing)}
        </p>
      )}
      <GameButton
        variant="secondary"
        className="w-full"
        disabled={missing > 0 || waiting}
        onClick={() => askClaim(house)}
      >
        <Users aria-hidden />
        여기 같이 살기
        {price > 0 && ` · ${price}`}
      </GameButton>
    </div>
  );
}
