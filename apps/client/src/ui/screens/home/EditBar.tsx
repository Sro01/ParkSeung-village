import type { PlacementProblem } from '@psv/game-core';
import { furnitureDef, type FurnitureDef } from '@psv/shared';
import { PackageOpen, RotateCw, Store } from 'lucide-react';
import {
  putAwaySelected,
  rotateSelected,
  selectFurniture,
  setEditing,
  setShopOpen,
  takeOut,
  useHomeStore,
} from '@/store/home';
import { cn } from '@/ui/cn';
import { BUTTON_BASE, GameButton } from '@/ui/components/GameButton';
import { toast } from '@/ui/components/Toast';
import { FurnitureThumb } from './FurnitureThumb';
import { NO_SPACE_TEXT } from './homeText';
import { useMyFurniture } from './useMyFurniture';

const PROBLEM_TEXT: Record<PlacementProblem, string> = {
  unknown: '여기에는 놓을 수 없어요',
  outside: '방 밖이에요',
  doorway: '문 앞은 비워 두세요',
  overlap: '다른 가구와 겹쳐요',
};

/** 꾸미기 모드의 아래 스트립. 나머지 화면은 비워 두어 3D에서 가구를 끌 수 있다 */
export function EditBar() {
  const selectedId = useHomeStore((s) => s.selectedId);
  const problem = useHomeStore((s) => s.problem);
  const { owned, placed } = useMyFurniture();
  const selected = selectedId ? furnitureDef(selectedId) : undefined;
  return (
    <div className="pointer-events-none absolute inset-x-(--edge) bottom-(--edge) flex flex-col items-center gap-2">
      {problem && (
        <p
          role="status"
          className="rounded-ui border border-danger/60 bg-glass-strong px-3 py-1 text-body font-semibold text-fg"
        >
          {PROBLEM_TEXT[problem]}
        </p>
      )}
      <section
        aria-label="꾸미기"
        data-ui
        className="pointer-events-auto flex w-full flex-col gap-1.5 rounded-panel border border-line bg-panel/94 p-1.5 shadow-sheet"
      >
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate px-1.5 text-body font-semibold">
            {selected ? (
              selected.name
            ) : (
              <span className="text-fg-dim">
                {owned.length > 0 && '가구를 골라 끌어서 옮겨 보세요'}
              </span>
            )}
          </p>
          {selected && (
            <>
              <GameButton
                variant="secondary"
                size="sm"
                onClick={() => {
                  if (!rotateSelected()) toast('여기서는 돌릴 수 없어요');
                }}
              >
                <RotateCw aria-hidden />
                돌리기
              </GameButton>
              <GameButton variant="secondary" size="sm" onClick={putAwaySelected}>
                <PackageOpen aria-hidden />
                치우기
              </GameButton>
            </>
          )}
          {owned.length > 0 && <ShopButton />}
          <GameButton size="sm" onClick={() => setEditing(false)}>
            완료
          </GameButton>
        </div>
        {owned.length > 0 ? (
          <ul
            aria-label="가진 가구"
            className="flex touch-pan-x gap-1.5 overflow-x-auto overscroll-contain"
          >
            {owned.map((def) => (
              <li key={def.id} className="shrink-0">
                <Tile def={def} placed={placed.has(def.id)} selected={def.id === selectedId} />
              </li>
            ))}
          </ul>
        ) : (
          <div className="flex h-16 items-center justify-center gap-3">
            <p className="text-body text-fg-dim">아직 가구가 없어요</p>
            <ShopButton />
          </div>
        )}
      </section>
    </div>
  );
}

function ShopButton() {
  return (
    <GameButton variant="secondary" size="sm" onClick={() => setShopOpen(true)}>
      <Store aria-hidden />
      가구점
    </GameButton>
  );
}

function Tile({
  def,
  placed,
  selected,
}: {
  def: FurnitureDef;
  placed: boolean;
  selected: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => {
        if (placed) selectFurniture(def.id);
        else if (!takeOut(def.id)) toast(NO_SPACE_TEXT);
      }}
      className={cn(
        BUTTON_BASE,
        'relative h-16 min-w-20 flex-col gap-0.5 border px-1.5 text-caption',
        selected ? 'border-accent bg-accent/15' : 'border-line bg-panel-item',
      )}
    >
      <FurnitureThumb def={def} className="size-9" />
      {def.name}
      {placed && (
        <span className="absolute top-0.5 right-0.5 rounded-chip bg-panel px-1 text-good">
          놓음
        </span>
      )}
    </button>
  );
}
