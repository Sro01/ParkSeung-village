import { House, RotateCw } from 'lucide-react';
import { closeDoor, enterHome, refreshHomes, useHomeStore } from '@/store/home';
import { GameButton } from '@/ui/components/GameButton';
import { ListRow } from '@/ui/components/ListRow';
import { Sheet, SheetContent } from '@/ui/components/Sheet';

/** 101동 현관: 내 집과 같은 마을 이웃 집 목록. 내 집은 목록을 못 받아도 들어갈 수 있다 */
export function HomeDoorSheet() {
  const open = useHomeStore((s) => s.doorOpen);
  const entering = useHomeStore((s) => s.entering);
  return (
    <Sheet open={open} onOpenChange={(next) => !next && closeDoor()}>
      <SheetContent title="마이룸">
        <div className="flex min-h-0 flex-1 flex-col gap-2 px-2 pt-2">
          <GameButton
            size="lg"
            className="w-full shrink-0"
            disabled={entering}
            onClick={() => void enterHome()}
          >
            <House aria-hidden />
            {entering ? '들어가는 중…' : '내 집 들어가기'}
          </GameButton>
          <h3 className="pt-1 text-caption font-semibold text-fg-dim">이웃 집</h3>
          <Neighbours />
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Neighbours() {
  const { status, list } = useHomeStore((s) => s.homes);
  const entering = useHomeStore((s) => s.entering);
  const neighbours = list.filter((h) => !h.mine);
  return (
    <div className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain">
      {status === 'error' && (
        <div role="alert" className="flex flex-col items-start gap-1 pb-1">
          <p className="text-body break-keep">이웃 집을 불러오지 못했어요</p>
          <GameButton variant="secondary" size="sm" onClick={() => void refreshHomes()}>
            <RotateCw aria-hidden />
            다시 불러오기
          </GameButton>
        </div>
      )}
      {neighbours.length > 0 ? (
        <ul aria-label="이웃 집">
          {neighbours.map((h) => (
            <li key={h.homeId}>
              <ListRow
                icon={<House aria-hidden />}
                trailing={h.visitors > 0 ? `지금 ${h.visitors}명` : undefined}
                disabled={entering}
                onClick={() => void enterHome(h.homeId)}
              >
                {h.nickname}네 집
              </ListRow>
            </li>
          ))}
        </ul>
      ) : (
        status !== 'error' && (
          <p role="status" className="text-body break-keep text-fg-dim">
            {status === 'ready'
              ? '같은 마을 주민이 생기면 여기서 놀러 갈 수 있어요'
              : '이웃 집을 불러오는 중…'}
          </p>
        )
      )}
    </div>
  );
}
