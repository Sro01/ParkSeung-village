import type { BuyFurnitureError } from '@psv/game-core';
import {
  FURNITURE,
  FURNITURE_CATEGORIES,
  type FurnitureCategory,
  type FurnitureDef,
} from '@psv/shared';
import { Coins } from 'lucide-react';
import { purchase, setShopOpen, takeOut, useHomeStore } from '@/store/home';
import { useProgressStore } from '@/store/progress';
import { GameButton } from '@/ui/components/GameButton';
import { HudChip } from '@/ui/components/HudChip';
import { Sheet, SheetContent } from '@/ui/components/Sheet';
import { toast } from '@/ui/components/Toast';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/shadcn/tabs';
import { FurnitureThumb } from './FurnitureThumb';
import { NO_SPACE_TEXT } from './homeText';
import { useMyFurniture } from './useMyFurniture';

const CATEGORY_LABEL: Record<FurnitureCategory, string> = {
  rest: '쉬기',
  table: '상',
  storage: '수납',
  deco: '꾸밈',
  cat: '씅질이',
};

const ERROR_TEXT: Record<BuyFurnitureError, string> = {
  UNKNOWN_ITEM: '없는 가구예요',
  ALREADY_OWNED: '이미 가지고 있어요',
  NOT_ENOUGH_COIN: '씅코인이 모자라요',
};

/** 가구점. 꾸미기 중에 열면 가진 가구를 바로 꺼내 놓을 수도 있다 */
export function FurnitureShop() {
  const open = useHomeStore((s) => s.shopOpen);
  return (
    <Sheet open={open} onOpenChange={setShopOpen}>
      <SheetContent
        title="가구점"
        className="w-[calc(min(26rem,calc(var(--app-w,100vw)*0.52))+var(--safe-right))]"
      >
        <Shelves />
      </SheetContent>
    </Sheet>
  );
}

function Shelves() {
  const coin = useProgressStore((s) => s.progress?.coin ?? 0);
  const editing = useHomeStore((s) => s.editing);
  const { owned, placed } = useMyFurniture();
  return (
    <>
      <HudChip
        aria-label={`씅코인 ${coin}개`}
        role="group"
        className="absolute top-[calc(var(--safe-top)+10px)] right-[calc(var(--safe-right)+56px)]"
      >
        <Coins aria-hidden />
        씅코인 <b className="font-extrabold">{coin}</b>
      </HudChip>
      <Tabs defaultValue={FURNITURE_CATEGORIES[0]} className="min-h-0 flex-1 gap-2 px-1 pt-3">
        <TabsList aria-label="가구 종류" className="w-full">
          {FURNITURE_CATEGORIES.map((c) => (
            <TabsTrigger key={c} value={c} className="flex-1 px-1 whitespace-nowrap">
              {CATEGORY_LABEL[c]}
            </TabsTrigger>
          ))}
        </TabsList>
        {FURNITURE_CATEGORIES.map((c) => (
          <TabsContent
            key={c}
            value={c}
            className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain"
          >
            <ul className="flex flex-col gap-1">
              {FURNITURE.filter((f) => f.category === c).map((def) => {
                const has = owned.some((f) => f.id === def.id);
                return (
                  <ShopRow
                    key={def.id}
                    def={def}
                    owned={has}
                    canPlace={editing && has && !placed.has(def.id)}
                    affordable={coin >= def.price}
                  />
                );
              })}
            </ul>
          </TabsContent>
        ))}
      </Tabs>
    </>
  );
}

const ACTION = 'min-w-[5.5rem] shrink-0 px-2';

function ShopRow({
  def,
  owned,
  canPlace,
  affordable,
}: {
  def: FurnitureDef;
  owned: boolean;
  canPlace: boolean;
  affordable: boolean;
}) {
  const buy = () => {
    const error = purchase(def.id);
    if (error) toast.error(ERROR_TEXT[error]);
    else toast.success(`${def.name} 구매 완료! 꾸미기에서 놓아 보세요`);
  };
  const place = () => {
    if (takeOut(def.id)) setShopOpen(false);
    else toast(NO_SPACE_TEXT);
  };
  return (
    <li
      aria-label={def.name}
      className="flex items-center gap-2.5 rounded-ui bg-panel-item py-1 pr-1 pl-2"
    >
      <FurnitureThumb def={def} className="size-11" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-body font-semibold">{def.name}</span>
        <span className="text-caption text-fg-dim">
          {def.w}×{def.d}칸
        </span>
      </span>
      {canPlace ? (
        <GameButton variant="secondary" size="sm" onClick={place} className={ACTION}>
          놓기
        </GameButton>
      ) : owned ? (
        <GameButton variant="ghost" size="sm" disabled className={ACTION}>
          보유
        </GameButton>
      ) : (
        <GameButton
          variant="secondary"
          size="sm"
          disabled={!affordable}
          onClick={buy}
          className={ACTION}
        >
          <Coins aria-hidden />
          {def.price} 사기
        </GameButton>
      )}
    </li>
  );
}
