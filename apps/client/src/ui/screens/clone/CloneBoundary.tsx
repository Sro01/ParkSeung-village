import { DoorOpen, RotateCcw } from 'lucide-react';
import { Component, useEffect, useState, type ReactNode } from 'react';
import { leaveClone, useCloneStore } from '@/store/clone';
import { GameButton } from '@/ui/components/GameButton';
import { Panel } from '@/ui/components/Panel';

/** 게임 화면 조각을 못 받거나 그리다 죽어도 앱 전체가 비지 않게 한다. 화면이 바뀌면 key로 새로 시작한다 */
export class CloneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? <Failed /> : this.props.children;
  }
}

/** 응답이 오지 않는 접속은 취소할 수 없어, 이만큼 기다리면 새로고침을 권한다 */
const STUCK_MS = 10_000;

export function Leaving() {
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setStuck(true), STUCK_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <>
      <p role="status" className="text-body break-keep text-fg-dim">
        {stuck ? '돌아가는 데 오래 걸리고 있어요' : '박승마을로 돌아가는 중…'}
      </p>
      {stuck && (
        <GameButton onClick={() => window.location.reload()}>
          <RotateCcw aria-hidden />
          새로고침
        </GameButton>
      )}
    </>
  );
}

function Failed() {
  const leaving = useCloneStore((s) => s.stage === 'leaving');
  return (
    <div className="pointer-events-auto flex h-full items-center justify-center p-(--edge)">
      <Panel className="w-full max-w-sm items-center text-center">
        {leaving ? (
          <Leaving />
        ) : (
          <>
            <p role="alert" className="text-body break-keep text-fg">
              화면을 불러오지 못했어요
            </p>
            <div className="flex w-full flex-wrap justify-center gap-2">
              {/* 못 받은 조각은 브라우저가 실패를 기억할 수 있어 새로고침한다. 게임 자리는 그대로 이어진다 */}
              <GameButton onClick={() => window.location.reload()}>
                <RotateCcw aria-hidden />
                다시 시도
              </GameButton>
              <GameButton variant="secondary" onClick={() => void leaveClone()}>
                <DoorOpen aria-hidden />
                마을로
              </GameButton>
            </div>
          </>
        )}
      </Panel>
    </div>
  );
}
