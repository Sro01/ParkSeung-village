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
import { BUY_ERROR_TEXT, NO_SPACE_TEXT, SHOP_ACTION } from './homeText';
import { BuyButton, ShopRow } from './ShopRow';
import { StyleShelf } from './StyleShelf';
import { useMyFurniture } from './useMyFurniture';

const CATEGORY_LABEL: Record<FurnitureCategory, string> = {
  rest: '쉬기',
  table: '상',
  storage: '수납',
  deco: '꾸밈',
  cat: '씅질이',
};

/** 가구점. 꾸미기 중에 열면 가진 가구를 바로 꺼내 놓을 수도 있다 */
export function FurnitureShop() {
  const open = useHomeStore((s) => s.shopOpen);
  return (
    <Sheet open={open} onOpenChange={setShopOpen}>
      <SheetContent
        title="가구점"
        className="w-[calc(clamp(21rem,calc(var(--app-w,100vw)*0.52),26rem)+var(--safe-right))]"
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
        <TabsList aria-label="가구 종류" className="w-full gap-0.5">
          {FURNITURE_CATEGORIES.map((c) => (
            <TabsTrigger key={c} value={c} className={TAB}>
              {CATEGORY_LABEL[c]}
            </TabsTrigger>
          ))}
          <TabsTrigger value="style" className={TAB}>
            벽지·바닥
          </TabsTrigger>
        </TabsList>
        {FURNITURE_CATEGORIES.map((c) => (
          <TabsContent key={c} value={c} className={LIST}>
            <ul className="flex flex-col gap-1">
              {FURNITURE.filter((f) => f.category === c).map((def) => {
                const has = owned.some((f) => f.id === def.id);
                return (
                  <FurnitureRow
                    key={def.id}
                    def={def}
                    owned={has}
                    canPlace={editing && has && !placed.has(def.id)}
                    coin={coin}
                  />
                );
              })}
            </ul>
          </TabsContent>
        ))}
        <TabsContent value="style" className={LIST}>
          <StyleShelf coin={coin} />
        </TabsContent>
      </Tabs>
    </>
  );
}

// 여섯 탭의 글자 수가 달라 글자 폭에 맞춰 나눈다(똑같이 나누면 좁은 폰에서 '벽지·바닥'이 넘친다)
const TAB = 'flex-auto px-1 whitespace-nowrap';
const LIST = 'min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain';

function FurnitureRow({
  def,
  owned,
  canPlace,
  coin,
}: {
  def: FurnitureDef;
  owned: boolean;
  canPlace: boolean;
  coin: number;
}) {
  const buy = () => {
    const error = purchase(def.id);
    if (error) toast.error(BUY_ERROR_TEXT[error]);
    else toast.success(`${def.name} 구매 완료! 꾸미기에서 놓아 보세요`);
  };
  const place = () => {
    if (takeOut(def.id)) setShopOpen(false);
    else toast(NO_SPACE_TEXT);
  };
  return (
    <ShopRow
      name={def.name}
      detail={`${def.w}×${def.d}칸`}
      note={def.note}
      thumb={<FurnitureThumb def={def} className="size-11" />}
    >
      {canPlace ? (
        <GameButton variant="secondary" size="sm" onClick={place} className={SHOP_ACTION}>
          놓기
        </GameButton>
      ) : owned ? (
        <GameButton variant="ghost" size="sm" disabled className={SHOP_ACTION}>
          보유
        </GameButton>
      ) : (
        <BuyButton price={def.price} coin={coin} onClick={buy} />
      )}
    </ShopRow>
  );
}
