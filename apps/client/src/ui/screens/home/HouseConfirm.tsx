import {
  closeHouseWindows,
  confirmClaim,
  useHouseStore,
  type ClaimKind,
  type ClaimOffer,
} from '@/store/house';
import { useProgressStore } from '@/store/progress';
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

const TEXT: Readonly<Record<ClaimKind, { title: string; about: string; ok: string }>> = {
  buy: {
    title: '이 집을 살까요?',
    about: '문패를 걸고 내 방을 꾸밀 수 있어요. 집은 한 번만 사면 돼요.',
    ok: '사기',
  },
  settle: {
    title: '이 집으로 정할까요?',
    about: '이미 산 집이 있어서 무료예요. 꾸며 둔 방이 그대로 들어와요.',
    ok: '정하기',
  },
  move: {
    title: '이 집으로 이사할까요?',
    about: '이사는 무료예요. 가구는 그대로 옮겨져요.',
    ok: '이사하기',
  },
  join: {
    title: '여기서 같이 살까요?',
    about: '이웃과 문패를 나란히 걸어요. 방은 따로 써요.',
    ok: '같이 살기',
  },
};

/** 집에 문패를 걸기 전의 확인 창 */
export function HouseConfirm() {
  const offer = useHouseStore((s) => s.confirm?.offer);
  return (
    <Dialog open={offer !== undefined} onOpenChange={(open) => !open && closeHouseWindows()}>
      {offer && <Offer offer={offer} />}
    </Dialog>
  );
}

function Offer({ offer }: { offer: ClaimOffer }) {
  const coin = useProgressStore((s) => s.progress?.coin ?? 0);
  const { title, about, ok } = TEXT[offer.kind];
  return (
    <DialogContent className="w-[min(24rem,calc(var(--app-w,100vw)-var(--safe-left)-var(--safe-right)-2rem))]">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="break-keep">{about}</DialogDescription>
      </DialogHeader>
      {offer.price > 0 && (
        <p className="flex justify-between rounded-ui border border-line bg-fg/8 px-3 py-2 font-semibold">
          <span>🪙 씅코인 {offer.price}개</span>
          <span className="text-fg-dim">지금 {coin}개</span>
        </p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <GameButton variant="secondary">취소</GameButton>
        </DialogClose>
        <GameButton onClick={confirmClaim}>
          {offer.price > 0 ? `${offer.price}개로 ${ok}` : ok}
        </GameButton>
      </DialogFooter>
    </DialogContent>
  );
}
