import { levelForPoints } from '@psv/game-core';
import { AFFINITY_LEVELS } from '@psv/shared';
import { Cat, Lock, Paintbrush, Store } from 'lucide-react';
import { setCatInvited, setEditing, setShopOpen, useHomeStore } from '@/store/home';
import { useProgressStore } from '@/store/progress';
import { cn } from '@/ui/cn';
import { GameButton } from '@/ui/components/GameButton';
import { HudChip } from '@/ui/components/HudChip';
import { toast } from '@/ui/components/Toast';

const TOP_LEVEL = AFFINITY_LEVELS.length;
const TOP_NAME = AFFINITY_LEVELS[TOP_LEVEL - 1]?.name;

/** 마이룸 오른쪽 위(미니맵 자리): 주인은 꾸미기·가구점·씅질이 초대, 손님은 누구네 집인지 */
export function HomeBar({ className }: { className?: string }) {
  const mine = useHomeStore((s) => s.room?.mine);
  const ownerName = useHomeStore((s) => s.room?.ownerName);
  if (mine === undefined) return null;
  if (!mine) {
    if (!ownerName) return null;
    return (
      <HudChip className={cn('max-w-[45%]', className)}>
        <span className="truncate">{ownerName}네 집에 놀러 왔어요</span>
      </HudChip>
    );
  }
  return (
    <div
      role="group"
      aria-label="내 집"
      // 좁은 폰에서는 왼쪽 위 정보 칩을 덮는 대신 두 줄이 된다
      className={cn('flex max-w-[45%] flex-wrap justify-end gap-2', className)}
    >
      <GameButton
        data-ui
        variant="hud"
        size="sm"
        className="pointer-events-auto"
        onClick={() => setEditing(true)}
      >
        <Paintbrush aria-hidden />
        꾸미기
      </GameButton>
      <GameButton
        data-ui
        variant="hud"
        size="sm"
        className="pointer-events-auto"
        onClick={() => setShopOpen(true)}
      >
        <Store aria-hidden />
        가구점
      </GameButton>
      <CatButton />
    </div>
  );
}

function CatButton() {
  const catHere = useHomeStore((s) => s.room?.catHere === true);
  const level = useProgressStore((s) => levelForPoints(s.progress?.affinityPoints ?? 0).level);
  const locked = level < TOP_LEVEL;
  return (
    <GameButton
      data-ui
      variant="hud"
      size="sm"
      className={cn('pointer-events-auto', locked && 'text-fg-dim')}
      onClick={() => {
        if (locked)
          toast(`${TOP_NAME}(${TOP_LEVEL}단계)가 되면 초대할 수 있어요 · 지금 ${level}단계`);
        else setCatInvited(!catHere);
      }}
    >
      {locked ? <Lock aria-label="잠김" /> : <Cat aria-hidden />}
      {!locked && catHere ? '씅질이 배웅' : '씅질이 초대'}
    </GameButton>
  );
}
