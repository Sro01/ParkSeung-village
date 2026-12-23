import { Coins } from 'lucide-react';
import type { ReactNode } from 'react';
import { GameButton } from '@/ui/components/GameButton';
import { SHOP_ACTION } from './homeText';

/** 가구점 한 줄: 그림, 이름, 오른쪽 버튼(children) */
export function ShopRow({
  name,
  detail,
  note,
  thumb,
  children,
}: {
  name: string;
  detail?: string;
  /** 이름 아래 설명 한 줄. 좁으면 여러 줄로 접힌다 */
  note?: string;
  thumb: ReactNode;
  children: ReactNode;
}) {
  return (
    <li
      aria-label={name}
      className="flex items-center gap-2.5 rounded-ui bg-panel-item py-1 pr-1 pl-2"
    >
      {thumb}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-body font-semibold break-keep wrap-anywhere">{name}</span>
        {detail && <span className="text-caption text-fg-dim">{detail}</span>}
        {note && (
          <span className="text-caption font-medium break-keep wrap-anywhere text-fg-dim">
            {note}
          </span>
        )}
      </span>
      {children}
    </li>
  );
}

export function BuyButton({
  price,
  coin,
  onClick,
}: {
  price: number;
  coin: number;
  onClick(): void;
}) {
  return (
    <GameButton
      variant="secondary"
      size="sm"
      disabled={coin < price}
      onClick={onClick}
      className={SHOP_ACTION}
    >
      <Coins aria-hidden />
      {price} 사기
    </GameButton>
  );
}
