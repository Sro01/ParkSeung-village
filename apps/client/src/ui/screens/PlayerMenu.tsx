import { EyeOff, Eye, X } from 'lucide-react';
import { toggleBlocked, useRoomStore } from '@/store/room';
import { cn } from '@/ui/cn';
import { GameButton } from '@/ui/components/GameButton';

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
        'pointer-events-auto flex items-center gap-2 rounded-game border-3 border-ink bg-paper p-1.5 pl-3 shadow-[0_3px_0_0_var(--color-ink)]',
        className,
      )}
    >
      <span className="max-w-32 truncate text-base font-extrabold">{nickname}</span>
      {isMe ? (
        <span className="text-sm font-bold text-ink/60">나예요</span>
      ) : (
        <GameButton
          variant={blocked ? 'secondary' : 'danger'}
          className="h-11 px-3 text-base"
          onClick={() => {
            toggleBlocked(playerId);
            onClose();
          }}
        >
          {blocked ? <Eye aria-hidden /> : <EyeOff aria-hidden />}
          {blocked ? '다시 보기' : '숨기기'}
        </GameButton>
      )}
      <GameButton variant="secondary" aria-label="닫기" className="h-11 px-2" onClick={onClose}>
        <X aria-hidden />
      </GameButton>
    </div>
  );
}
