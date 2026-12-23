import { BUGEO_PRICE, CHURU_PRICE, levelForPoints } from '@psv/game-core';
import {
  AFFINITY_LEVELS,
  type BodyPart,
  type Outfit,
  type OutfitItemDef,
  type OutfitSlot,
  type PlayerProgress,
} from '@psv/shared';
import { Candy, Coins, Fish, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useProgressStore } from '@/store/progress';
import { useSessionStore } from '@/store/session';
import { cn } from '@/ui/cn';
import { BUTTON_BASE, GameButton } from '@/ui/components/GameButton';
import { HudChip } from '@/ui/components/HudChip';
import { IconButton } from '@/ui/components/IconButton';
import { Panel } from '@/ui/components/Panel';
import { toast } from '@/ui/components/Toast';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/shadcn/tabs';
import { BODY_PART_INFO } from './Collection';
import {
  buy,
  buyBugeo,
  buyChuru,
  isOwned,
  itemsFor,
  wear,
  withSubject,
  type RuleResult,
  type WardrobeError,
} from './wardrobeRules';
import type { WardrobePreview } from '@/render/wardrobePreview';

type Tab = OutfitSlot | 'snack';

const TABS: readonly { id: Tab; label: string }[] = [
  { id: 'top', label: '상의' },
  { id: 'bottom', label: '하의' },
  { id: 'hat', label: '모자' },
  { id: 'snack', label: '간식' },
];
const SLOT_TABS = TABS.filter((t): t is { id: OutfitSlot; label: string } => t.id !== 'snack');

/** 츄르는 이 단계(츄르 셔틀)부터 쓸 수 있다 */
const CHURU_MIN_LEVEL = 2;

const ERROR_TEXT: Record<WardrobeError, string> = {
  UNKNOWN_ITEM: '없는 옷이에요',
  WRONG_GENDER: '입을 수 없는 옷이에요',
  WRONG_SLOT: '입을 수 없는 자리예요',
  ALREADY_OWNED: '이미 가지고 있어요',
  NOT_OWNED: '먼저 사야 입을 수 있어요',
  NOT_ENOUGH_COIN: '씅코인이 모자라요',
  CANNOT_REMOVE: '벗을 수 없어요',
};

const SHAPE_LABEL: Record<OutfitSlot, Record<string, string>> = {
  top: { long: '긴팔', short: '반팔' },
  bottom: { long: '긴 하의', short: '짧은 하의' },
  hat: { cap: '캡', beanie: '비니', straw: '밀짚' },
};

function exposureWarning(parts: readonly BodyPart[]): string | null {
  const groups = [...new Set(parts.map((p) => BODY_PART_INFO[p].group))];
  if (groups.length === 0) return null;
  return `${withSubject(groups.join('·'))} 드러나요 — 물릴 수 있어요`;
}

/** 규칙 함수의 결과를 진행에 반영하고, 막히면 이유를 토스트로 알린다 */
function commit(apply: (p: PlayerProgress) => RuleResult): boolean {
  const current = useProgressStore.getState().progress;
  if (!current) return false;
  const result = apply(current);
  if (!result.ok) {
    toast.error(ERROR_TEXT[result.error]);
    return false;
  }
  useProgressStore.getState().update(() => result.progress);
  return true;
}

/** 옷장·간식: 어디서든 `useSessionStore.getState().openWardrobe()`로 연다. 왼쪽에 내 캐릭터 미리보기가 돈다 */
export function Wardrobe() {
  const close = useSessionStore((s) => s.closeWardrobe);
  const progress = useProgressStore((s) => s.progress);
  const [tab, setTab] = useState<Tab>('top');
  // 구매·착용 전에도 입어 볼 수 있게 미리보기 옷은 진행과 따로 둔다
  const [tryOn, setTryOn] = useState<Outfit | null>(progress?.outfit ?? null);
  const preview = useRef<WardrobePreview | null>(null);
  // 미리보기가 늦게 열려도 그 사이 고른 옷으로 시작하게 최신 값을 쥐고 있는다
  const tryOnRef = useRef(tryOn);

  useEffect(() => {
    const start = useProgressStore.getState().progress;
    if (!start) return;
    let cancelled = false;
    void import('@/render/wardrobePreview')
      .then((m) => m.openWardrobePreview(start.gender, tryOnRef.current ?? start.outfit))
      .then((view) => {
        if (cancelled) return view.close();
        preview.current = view;
        if (tryOnRef.current) view.setOutfit(tryOnRef.current);
      })
      // WebGL을 못 쓰는 기기에서도 옷장은 미리보기 없이 쓸 수 있다
      .catch(() => undefined);
    return () => {
      cancelled = true;
      preview.current?.close();
      preview.current = null;
    };
  }, []);

  useEffect(() => {
    tryOnRef.current = tryOn;
    if (tryOn) preview.current?.setOutfit(tryOn);
  }, [tryOn]);

  if (!progress || !tryOn) return null;

  const wearItem = (itemId: string | null, slot: OutfitSlot) => {
    if (commit((p) => wear(p, itemId, slot))) setTryOn((t) => (t ? { ...t, [slot]: itemId } : t));
  };

  return (
    <div className="flex h-full items-stretch justify-end p-(--edge)">
      <Panel aria-label="옷장" data-ui className="min-h-0 w-[min(26rem,52%)] gap-2 bg-panel/90 p-3">
        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="min-h-0 flex-1 gap-2">
          <Wallet progress={progress} />
          <div className="flex items-center gap-1">
            <TabsList aria-label="옷 종류" className="min-w-0 flex-1">
              {TABS.map((t) => (
                <TabsTrigger key={t.id} value={t.id} className="flex-1 px-1 whitespace-nowrap">
                  {t.label}
                </TabsTrigger>
              ))}
            </TabsList>
            <IconButton label="닫기" variant="ghost" onClick={close}>
              <X aria-hidden />
            </IconButton>
          </div>
          {SLOT_TABS.map((t) => (
            <TabsContent key={t.id} value={t.id} className={LIST}>
              <ul className="flex flex-col gap-1">
                {t.id === 'hat' && (
                  <BareHeadRow
                    wearing={progress.outfit.hat === null}
                    selected={tryOn.hat === null}
                    onSelect={() => setTryOn({ ...tryOn, hat: null })}
                    onTakeOff={() => wearItem(null, 'hat')}
                  />
                )}
                {itemsFor(progress.gender, t.id).map((item) => (
                  <ItemRow
                    key={item.id}
                    item={item}
                    progress={progress}
                    selected={tryOn[item.slot] === item.id}
                    onSelect={() => setTryOn({ ...tryOn, [item.slot]: item.id })}
                    onBuy={() => {
                      if (commit((p) => buy(p, item.id))) toast.success(`${item.name} 구매 완료`);
                    }}
                    onWear={() => wearItem(item.id, item.slot)}
                  />
                ))}
              </ul>
            </TabsContent>
          ))}
          <TabsContent value="snack" className={LIST}>
            <SnackTab progress={progress} />
          </TabsContent>
        </Tabs>
      </Panel>
    </div>
  );
}

const LIST = 'min-h-0 flex-1 overflow-y-auto overscroll-contain touch-pan-y';

function Wallet({ progress }: { progress: PlayerProgress }) {
  return (
    <div
      role="group"
      aria-label={`씅코인 ${progress.coin}개, 북어 ${progress.bugeo}개, 츄르 ${progress.churu}개`}
      className="flex gap-2"
    >
      <HudChip aria-hidden>
        <Coins />
        씅코인 <b className="font-extrabold">{progress.coin}</b>
      </HudChip>
      <HudChip aria-hidden>
        <Fish />
        북어 <b className="font-extrabold">{progress.bugeo}</b>
      </HudChip>
      <HudChip aria-hidden>
        <Candy />
        츄르 <b className="font-extrabold">{progress.churu}</b>
      </HudChip>
    </div>
  );
}

const ROW = 'flex items-center gap-2 rounded-ui py-1 pr-1 pl-2';
const rowTone = (selected: boolean) =>
  selected ? 'bg-accent/15 ring-1 ring-accent/60' : 'bg-panel-item';
const PICK = cn(...BUTTON_BASE, 'min-w-0 flex-1 justify-start gap-2.5 text-left');
/** 행 오른쪽 작은 버튼(폭을 맞춰 줄이 가지런하다) */
const ACTION = 'min-w-[5.5rem] shrink-0 px-2';

function ItemRow({
  item,
  progress,
  selected,
  onSelect,
  onBuy,
  onWear,
}: {
  item: OutfitItemDef;
  progress: PlayerProgress;
  selected: boolean;
  onSelect(): void;
  onBuy(): void;
  onWear(): void;
}) {
  const owned = isOwned(progress, item);
  const worn = progress.outfit[item.slot] === item.id;
  const warning = exposureWarning(item.exposes);
  return (
    <li aria-label={item.name} data-item={item.id} className={cn(ROW, rowTone(selected))}>
      <button type="button" aria-pressed={selected} onClick={onSelect} className={PICK}>
        <span
          aria-hidden
          className="size-7 shrink-0 rounded-ui border border-line-strong"
          style={{ backgroundColor: item.color }}
        />
        <span className="flex min-w-0 flex-col">
          <span className="flex flex-wrap items-center gap-x-1.5">
            <span className="text-body font-semibold">{item.name}</span>
            <span className="rounded-chip bg-fg/12 px-1.5 text-caption font-medium text-fg-dim">
              {SHAPE_LABEL[item.slot][item.shape]}
            </span>
            {owned && <span className="text-caption font-semibold text-good">보유</span>}
          </span>
          {warning && <span className="text-caption text-danger">{warning}</span>}
        </span>
      </button>
      {worn ? (
        <GameButton variant="ghost" size="sm" disabled className={ACTION}>
          착용 중
        </GameButton>
      ) : owned ? (
        <GameButton variant="secondary" size="sm" onClick={onWear} className={ACTION}>
          입기
        </GameButton>
      ) : (
        <GameButton
          variant="secondary"
          size="sm"
          disabled={progress.coin < item.price}
          onClick={onBuy}
          className={ACTION}
        >
          <Coins aria-hidden />
          {item.price} 사기
        </GameButton>
      )}
    </li>
  );
}

function BareHeadRow({
  wearing,
  selected,
  onSelect,
  onTakeOff,
}: {
  wearing: boolean;
  selected: boolean;
  onSelect(): void;
  onTakeOff(): void;
}) {
  return (
    <li aria-label="모자 없음" className={cn(ROW, rowTone(selected))}>
      <button type="button" aria-pressed={selected} onClick={onSelect} className={PICK}>
        <span
          aria-hidden
          className="grid size-7 shrink-0 place-items-center rounded-ui border border-dashed border-line-strong text-fg-dim [&_svg]:size-4"
        >
          <X />
        </span>
        <span className="text-body font-semibold">모자 없음</span>
      </button>
      <GameButton
        variant={wearing ? 'ghost' : 'secondary'}
        size="sm"
        disabled={wearing}
        onClick={onTakeOff}
        className={ACTION}
      >
        {wearing ? '착용 중' : '벗기'}
      </GameButton>
    </li>
  );
}

function SnackTab({ progress }: { progress: PlayerProgress }) {
  const level = levelForPoints(progress.affinityPoints).level;
  const unlockName = AFFINITY_LEVELS.find((l) => l.level === CHURU_MIN_LEVEL)?.name;
  return (
    <ul className="flex flex-col gap-1">
      <SnackRow
        name="북어"
        description="씅질이가 달라고 하는 간식"
        icon={<Fish />}
        price={BUGEO_PRICE}
        coin={progress.coin}
        onBuy={() => commit(buyBugeo) && toast.success('북어 구매 완료')}
      />
      <SnackRow
        name="츄르"
        description="씅질이가 제일 좋아하는 간식"
        icon={<Candy />}
        price={CHURU_PRICE}
        coin={progress.coin}
        onBuy={() => commit(buyChuru) && toast.success('츄르 구매 완료')}
        note={
          level < CHURU_MIN_LEVEL && unlockName
            ? `${withSubject(unlockName)} 되면 드릴 수 있어요`
            : null
        }
      />
    </ul>
  );
}

function SnackRow({
  name,
  description,
  icon,
  price,
  coin,
  note,
  onBuy,
}: {
  name: string;
  description: string;
  icon: ReactNode;
  price: number;
  coin: number;
  note?: string | null;
  onBuy(): void;
}) {
  return (
    <li aria-label={name} className={cn(ROW, 'flex-wrap bg-panel-item')}>
      <span
        aria-hidden
        className="grid size-7 shrink-0 place-items-center rounded-ui bg-accent text-on-accent [&_svg]:size-4"
      >
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-body font-semibold">{name}</span>
        <span className="text-caption text-fg-dim">{description}</span>
      </span>
      <GameButton
        variant="secondary"
        size="sm"
        aria-label={`${name} 사기`}
        disabled={coin < price}
        onClick={onBuy}
        className={ACTION}
      >
        <Coins aria-hidden />
        {price} 사기
      </GameButton>
      {note && <p className="w-full px-1 text-caption font-semibold text-danger">{note}</p>}
    </li>
  );
}
