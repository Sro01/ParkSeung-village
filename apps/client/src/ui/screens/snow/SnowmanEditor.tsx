import { SNOWMAN_PARTS, type SnowmanSlot } from '@psv/shared';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { choosePart, closeSnowman, removeSnowman, useSnowStore } from '@/store/snow';
import { GameButton } from '@/ui/components/GameButton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/shadcn/tabs';

const SLOT_NAMES: Record<SnowmanSlot, string> = {
  face: '얼굴',
  hat: '모자',
  scarf: '목도리',
  arms: '팔',
};
const SLOTS = Object.keys(SLOT_NAMES) as SnowmanSlot[];

/** 눈사람 꾸미기: 아래 스트립. 고르면 3D 눈사람에 바로 보인다 */
export function SnowmanEditor() {
  const id = useSnowStore((s) => s.editing?.id ?? null);
  // 다른 눈사람을 열면 고른 탭과 치우기 확인을 처음부터 다시 한다
  return id === null ? null : <Editor key={id} />;
}

function Editor() {
  const editing = useSnowStore((s) => s.editing);
  const [confirming, setConfirming] = useState(false);
  if (!editing) return null;
  return (
    <section
      data-ui
      role="dialog"
      aria-label="눈사람 꾸미기"
      className="pointer-events-auto absolute inset-x-(--edge) bottom-(--edge) mx-auto max-w-150 animate-sheet-bottom rounded-panel border border-line bg-glass-strong p-2 text-fg shadow-sheet"
    >
      <Tabs defaultValue="face" className="gap-2">
        <div className="flex items-center gap-2">
          {confirming ? (
            <>
              <p className="min-w-0 flex-1 px-1 text-body font-semibold">이 눈사람을 치울까요?</p>
              <GameButton variant="secondary" size="sm" onClick={() => setConfirming(false)}>
                그대로 두기
              </GameButton>
              <GameButton variant="danger" size="sm" onClick={removeSnowman}>
                치우기
              </GameButton>
            </>
          ) : (
            <>
              <TabsList aria-label="꾸밀 곳">
                {SLOTS.map((slot) => (
                  <TabsTrigger key={slot} value={slot} className="px-3">
                    {SLOT_NAMES[slot]}
                  </TabsTrigger>
                ))}
              </TabsList>
              <span className="flex-1" />
              {editing.mine && (
                <GameButton variant="ghost" size="sm" onClick={() => setConfirming(true)}>
                  <Trash2 aria-hidden />
                  치우기
                </GameButton>
              )}
              <GameButton size="sm" onClick={closeSnowman}>
                완료
              </GameButton>
            </>
          )}
        </div>
        {SLOTS.map((slot) => (
          <TabsContent key={slot} value={slot}>
            <ul className="flex touch-pan-x gap-2 overflow-x-auto overscroll-contain">
              {SNOWMAN_PARTS[slot].map((part) => {
                const chosen = editing.look[slot] === part.id;
                return (
                  <li key={part.id} className="shrink-0">
                    <GameButton
                      variant="secondary"
                      aria-pressed={chosen}
                      onClick={() => choosePart(slot, part.id)}
                      className={chosen ? 'h-11 border-accent bg-accent/15 px-4' : 'h-11 px-4'}
                    >
                      {part.name}
                    </GameButton>
                  </li>
                );
              })}
            </ul>
          </TabsContent>
        ))}
      </Tabs>
    </section>
  );
}
