import { levelForPoints } from '@psv/game-core';
import {
  AFFINITY_LEVELS,
  type BodyPart,
  type Outfit,
  type OutfitItemDef,
  type OutfitSlot,
  type PlayerProgress,
} from '@psv/shared';
import { Candy, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useProgressStore } from '@/store/progress';
import { useSessionStore } from '@/store/session';
import { cn } from '@/ui/cn';
import { GameButton } from '@/ui/components/GameButton';
import { Panel } from '@/ui/components/Panel';
import { toast } from '@/ui/components/Toast';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/shadcn/tabs';
import { BODY_PART_INFO } from './Collection';
import {
  buy,
  buyChuru,
  CHURU_PRICE,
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
  NOT_ENOUGH_BUGEO: '북어가 모자라요',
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
    <div className="flex h-full items-stretch justify-end p-2 pt-6">
      <Panel title="옷장" data-ui className="min-h-0 w-[min(26rem,56%)] gap-2 bg-paper/90 p-3 pt-7">
        <div className="absolute top-2 right-2">
          <GameButton variant="secondary" className="px-3" onClick={close} aria-label="닫기">
            <X aria-hidden />
          </GameButton>
        </div>
        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="min-h-0 flex-1 gap-2">
          <TabsList aria-label="옷 종류" className="max-w-[calc(100%-3.5rem)]">
            {TABS.map((t) => (
              <TabsTrigger key={t.id} value={t.id} className="flex-1 px-1 whitespace-nowrap">
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
          <Wallet progress={progress} />
          {SLOT_TABS.map((t) => (
            <TabsContent key={t.id} value={t.id} className={LIST}>
              <ul className="flex flex-col gap-2">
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

const LIST = 'min-h-0 flex-1 overflow-y-auto overscroll-contain touch-pan-y pr-1 pb-1';

function Wallet({ progress }: { progress: PlayerProgress }) {
  return (
    <p
      aria-label={`북어 ${progress.bugeo}개, 츄르 ${progress.churu}개`}
      className="flex gap-4 text-base font-extrabold"
    >
      <span aria-hidden>🐟 북어 {progress.bugeo}</span>
      <span aria-hidden>츄르 {progress.churu}</span>
    </p>
  );
}

const ROW = 'flex items-center gap-2 rounded-game border-3 p-1';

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
    <li
      aria-label={item.name}
      data-item={item.id}
      className={cn(ROW, selected ? 'border-ink bg-accent/60' : 'border-transparent bg-white/70')}
    >
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-game text-left outline-none focus-visible:ring-4 focus-visible:ring-accent"
      >
        <span
          aria-hidden
          className="size-9 shrink-0 rounded-lg border-3 border-ink"
          style={{ backgroundColor: item.color }}
        />
        <span className="flex min-w-0 flex-col">
          <span className="flex flex-wrap items-center gap-x-1.5 leading-tight">
            <span className="text-base font-black">{item.name}</span>
            <span className="rounded-full bg-ink/10 px-1.5 text-xs font-extrabold">
              {SHAPE_LABEL[item.slot][item.shape]}
            </span>
            {owned && <span className="text-xs font-extrabold text-grass-deep">보유</span>}
          </span>
          {warning && (
            <span className="text-xs leading-tight font-bold text-danger-deep">{warning}</span>
          )}
        </span>
      </button>
      {worn ? (
        <GameButton variant="secondary" size="md" disabled className={ACTION}>
          착용 중
        </GameButton>
      ) : owned ? (
        <GameButton onClick={onWear} className={ACTION}>
          입기
        </GameButton>
      ) : (
        <GameButton
          variant="secondary"
          disabled={progress.bugeo < item.price}
          onClick={onBuy}
          className={ACTION}
        >
          🐟 {item.price} 사기
        </GameButton>
      )}
    </li>
  );
}

const ACTION = 'h-11 shrink-0 px-3 text-base';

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
    <li
      aria-label="모자 없음"
      className={cn(ROW, selected ? 'border-ink bg-accent/60' : 'border-transparent bg-white/70')}
    >
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-game text-left outline-none focus-visible:ring-4 focus-visible:ring-accent"
      >
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center rounded-lg border-3 border-dashed border-ink text-lg"
        >
          ✕
        </span>
        <span className="text-base font-black">모자 없음</span>
      </button>
      <GameButton
        variant={wearing ? 'secondary' : 'primary'}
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
    <ul className="flex flex-col gap-2">
      <li aria-label="츄르" className={cn(ROW, 'flex-wrap border-transparent bg-white/70')}>
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center rounded-lg border-3 border-ink bg-accent"
        >
          <Candy className="size-5" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col leading-tight">
          <span className="text-base font-black">츄르</span>
          <span className="text-xs font-bold text-ink/70">씅질이가 제일 좋아하는 간식</span>
        </span>
        <GameButton
          variant="secondary"
          aria-label="츄르 사기"
          disabled={progress.bugeo < CHURU_PRICE}
          onClick={() => commit(buyChuru) && toast.success('츄르 구매 완료')}
          className={ACTION}
        >
          🐟 {CHURU_PRICE} 사기
        </GameButton>
        {level < CHURU_MIN_LEVEL && unlockName && (
          <p className="w-full px-1 text-sm font-extrabold text-danger-deep">
            {withSubject(unlockName)} 되면 드릴 수 있어요
          </p>
        )}
      </li>
    </ul>
  );
}
