import { useEffect, useState } from 'react';
import { GameButton } from '@/ui/components/GameButton';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/ui/shadcn/dialog';

const SEEN_KEY = 'psv.pwaHintSeen';

function isIosSafari(): boolean {
  const ua = navigator.userAgent;
  // iPadOS 사파리는 맥 UA를 쓰므로 터치 지점 수로 구분한다
  const ios = /iP(hone|ad|od)/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  return ios && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
}

function isStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean };
  return (
    nav.standalone === true ||
    matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches
  );
}

function readSeen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) !== null;
  } catch {
    return true;
  }
}

function markSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, '1');
  } catch {
    // 사파리 사생활 보호 모드 등 저장소가 막히면 다음에도 안내가 뜨는 정도로 그친다
  }
}

function shouldShow(): boolean {
  return isIosSafari() && !isStandalone() && !readSeen();
}

export function PwaHint() {
  const [open, setOpen] = useState(shouldShow);

  // 닫지 않고 새로 고쳐도 다시 뜨지 않도록 보이는 순간 기록한다
  useEffect(() => {
    if (open) markSeen();
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>홈 화면에 추가하면 더 넓게!</DialogTitle>
          <DialogDescription>
            사파리 아래쪽 <b className="font-extrabold text-fg">공유</b> 버튼 →{' '}
            <b className="font-extrabold text-fg">홈 화면에 추가</b>를 누르면 주소창 없이 전체 화면으로
            즐길 수 있어요.
          </DialogDescription>
        </DialogHeader>
        <p className="rounded-ui border border-line bg-fg/8 px-3 py-2 text-caption font-medium text-fg-dim">
          홈 화면 앱은 사파리와 저장 공간이 달라요. 사파리에서 하던 진행을 옮기려면 설정의{' '}
          <b className="font-extrabold text-fg">이전 코드</b>를 쓰세요.
        </p>
        <DialogFooter>
          <DialogClose asChild>
            <GameButton>알겠어요</GameButton>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
