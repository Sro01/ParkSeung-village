import { levelForPoints } from '@psv/game-core';
import { AFFINITY_LEVELS } from '@psv/shared';
import { Cat, Lightbulb, LightbulbOff, Lock, Paintbrush, Store } from 'lucide-react';
import {
  setCatInvited,
  setEditing,
  setShopOpen,
  toggleRoomLight,
  useHomeStore,
} from '@/store/home';
import { hudBlockRef } from '@/store/hud';
import { useProgressStore } from '@/store/progress';
import { cn } from '@/ui/cn';
import { GameButton } from '@/ui/components/GameButton';
import { HudChip } from '@/ui/components/HudChip';
import { IconButton } from '@/ui/components/IconButton';
import { toast } from '@/ui/components/Toast';

const TOP_LEVEL = AFFINITY_LEVELS.length;
const TOP_NAME = AFFINITY_LEVELS[TOP_LEVEL - 1]?.name;

/** 마이룸 오른쪽 위(미니맵 자리): 주인은 꾸미기·가구점, 손님은 누구네 집인지. 씅질이 초대는 집사 누구나, 방 불은 모두 */
export function HomeBar({ className }: { className?: string }) {
  const mine = useHomeStore((s) => s.room?.mine);
  const ownerName = useHomeStore((s) => s.room?.ownerName);
  if (mine === undefined) return null;
  if (!mine) {
    return (
      <div
        ref={hudBlockRef}
        className={cn('flex max-w-[45%] flex-wrap items-center justify-end gap-2', className)}
      >
        {ownerName && (
          <HudChip className="min-w-0">
            <span className="truncate">{ownerName}네 집에 놀러 왔어요</span>
          </HudChip>
        )}
        <CatButton />
        <LightButton />
      </div>
    );
  }
  return (
    <div
      ref={hudBlockRef}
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
      <LightButton />
    </div>
  );
}

function LightButton() {
  const on = useHomeStore((s) => s.roomLightOn);
  return (
    <IconButton
      data-ui
      label={on ? '불 끄기' : '불 켜기'}
      className="pointer-events-auto shrink-0"
      onClick={toggleRoomLight}
    >
      {on ? <Lightbulb aria-hidden /> : <LightbulbOff aria-hidden />}
    </IconButton>
  );
}

/** 집사가 아닌 손님에게는 없다. 집사가 아닌 주인은 손님이 부른 씅질이를 배웅만 한다 */
function CatButton() {
  const mine = useHomeStore((s) => s.room?.mine === true);
  const catHere = useHomeStore((s) => s.room?.catHere === true);
  const level = useProgressStore((s) => levelForPoints(s.progress?.affinityPoints ?? 0).level);
  const butler = level >= TOP_LEVEL;
  if (!butler && !mine) return null;
  const locked = !butler && !catHere;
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
      {catHere ? '씅질이 배웅' : '씅질이 초대'}
    </GameButton>
  );
}
