import { EyeOff, Eye, X } from 'lucide-react';
import { toggleBlocked, useRoomStore } from '@/store/room';
import { cn } from '@/ui/cn';
import { GameButton } from '@/ui/components/GameButton';
import { IconButton } from '@/ui/components/IconButton';

export interface PlayerMenuProps {
  /** 공개 id(= 방 상태 players의 키) */
  playerId: string;
  nickname: string;
  onClose: () => void;
  className?: string;
}

/**
 * 주민 이름(로그·이름표)을 눌렀을 때 뜨는 작은 메뉴: 숨기기/다시 보기.
 * 위치는 부르는 쪽이 className으로 정한다(이름표 옆 등).
 */
export function PlayerMenu({ playerId, nickname, onClose, className }: PlayerMenuProps) {
  const blocked = useRoomStore((s) => s.blocked.includes(playerId));
  const isMe = useRoomStore((s) => s.selfId === playerId);

  return (
    <div
      data-ui
      role="group"
      aria-label={`${nickname} 메뉴`}
      className={cn(
        'pointer-events-auto flex items-center gap-2 rounded-panel border border-line bg-panel py-1 pr-1 pl-3 text-fg shadow-sheet',
        className,
      )}
    >
      <span className="max-w-32 truncate text-body font-extrabold">{nickname}</span>
      {isMe ? (
        <span className="px-2 text-caption font-medium text-fg-dim">나예요</span>
      ) : (
        <GameButton
          variant={blocked ? 'secondary' : 'danger'}
          size="sm"
          onClick={() => {
            toggleBlocked(playerId);
            onClose();
          }}
        >
          {blocked ? <Eye aria-hidden /> : <EyeOff aria-hidden />}
          {blocked ? '다시 보기' : '숨기기'}
        </GameButton>
      )}
      <IconButton label="닫기" variant="ghost" onClick={onClose}>
        <X />
      </IconButton>
    </div>
  );
}
