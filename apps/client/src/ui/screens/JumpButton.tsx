import { ChevronsUp } from 'lucide-react';
import { useRef } from 'react';
import { useCatStore, useFloatsCovered } from '@/store/cat';
import { pressJump } from '@/store/room';
import { FanButton } from './FanButton';

/** 오른쪽 아래 부채꼴의 꼭짓점에 늘 있는 점프 버튼. 앉아 있으면 일어난다. 못 누르는 때는 흐리고, 메뉴·시트가 덮으면 내린다 */
export function JumpButton() {
  const usable = useCatStore((s) => s.status.jump !== null);
  const covered = useFloatsCovered();
  const held = useRef(false);
  if (covered) return null;
  const release = () => {
    held.current = false;
  };
  return (
    <FanButton
      slot="jump"
      label="점프"
      keyHint="Space"
      disabled={!usable}
      // 손을 뗄 때가 아니라 닿는 순간 뛴다
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        held.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        pressJump();
      }}
      onPointerUp={release}
      onLostPointerCapture={release}
      // 키보드·보조 기술의 누름(detail 0)만 받는다. 조이스틱을 쥔 채 누르면 multiTouchTap이 누르는 중에 click을 대신 낸다
      onClick={(e) => {
        if (e.detail === 0 && !held.current) pressJump();
      }}
    >
      <ChevronsUp aria-hidden />
    </FanButton>
  );
}
