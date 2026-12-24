import { sanitizeStyle } from '@psv/game-core';
import { DEFAULT_HOME_STYLE, HOME_STYLES, type HomeStyleSlot } from '@psv/shared';
import { ImageIcon, PaintRoller } from 'lucide-react';
import { applyStyle, purchase } from '@/store/home';
import { useProgressStore } from '@/store/progress';
import { GameButton } from '@/ui/components/GameButton';
import { toast } from '@/ui/components/Toast';
import { LazyThumb } from './LazyThumb';
import { BuyButton, ShopRow } from './ShopRow';
import { BUY_ERROR_TEXT, SHOP_ACTION } from './homeText';

const load = async (id: string) => {
  const swatches = await import('@/render/home/homeStyles');
  return id === 'frame_seungjil' ? swatches.frameSwatch() : swatches.styleSwatch(id);
};

/** 바르는 것(벽지·바닥)과 거는 것(액자)의 말 */
const WORDS: Record<HomeStyleSlot, { use: string; bought: string; fail: string }> = {
  wall: { use: '바르기', bought: '바로 발랐어요', fail: '지금은 바를 수 없어요' },
  floor: { use: '바르기', bought: '바로 발랐어요', fail: '지금은 바를 수 없어요' },
  frame: { use: '걸기', bought: '바로 걸었어요', fail: '지금은 걸 수 없어요' },
};

/** 가구점의 벽지·바닥·액자. 사면 저장소가 바로 바르거나 건다 */
export function StyleShelf({ coin }: { coin: number }) {
  const items = useProgressStore((s) => s.progress?.ownedItems) ?? [];
  const saved = useProgressStore((s) => s.progress?.homeStyle) ?? DEFAULT_HOME_STYLE;
  const current = sanitizeStyle(saved, items);
  return (
    <ul className="flex flex-col gap-1">
      {HOME_STYLES.map((def) => (
        <ShopRow
          key={def.id}
          name={def.name}
          thumb={
            <LazyThumb
              id={def.id}
              load={load}
              icon={def.slot === 'frame' ? ImageIcon : PaintRoller}
              className="size-11 overflow-hidden rounded-chip"
            />
          }
        >
          {current[def.slot] === def.id ? (
            <GameButton variant="ghost" size="sm" disabled className={SHOP_ACTION}>
              사용 중
            </GameButton>
          ) : def.price === 0 || items.includes(def.id) ? (
            <GameButton
              variant="secondary"
              size="sm"
              className={SHOP_ACTION}
              onClick={() => {
                if (!applyStyle(def.id)) toast(WORDS[def.slot].fail);
              }}
            >
              {def.id === 'frame_none' ? '떼기' : WORDS[def.slot].use}
            </GameButton>
          ) : (
            <BuyButton
              price={def.price}
              coin={coin}
              onClick={() => {
                const error = purchase(def.id);
                if (error) toast.error(BUY_ERROR_TEXT[error]);
                else toast.success(`${def.name} 구매 완료! ${WORDS[def.slot].bought}`);
              }}
            />
          )}
        </ShopRow>
      ))}
    </ul>
  );
}
