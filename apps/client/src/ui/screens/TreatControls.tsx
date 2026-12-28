import { ROAST_GOLDEN } from '@psv/shared';
import { Coffee, Cookie, X } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { useActTarget, useCatStore, useFloatsCovered } from '@/store/cat';
import { hudBlockRef } from '@/store/hud';
import { bindRoastGauge, eatTreat, stowTreat } from '@/store/treats';
import { IconButton } from '@/ui/components/IconButton';
import { KeyHint } from '@/ui/components/KeyHint';

/** 부채꼴 왼쪽 위 한 줄: 굽기 게이지, 먹기·마시기, 치우기 */
export function TreatControls() {
  const treat = useCatStore((s) => s.status.treat);
  const onKey = useActTarget() === 'treat';
  if (useFloatsCovered() || !treat) return null;
  return (
    <div
      ref={hudBlockRef}
      className="absolute right-[calc(var(--fan-extent)+12px)] bottom-[calc(var(--edge)+var(--sit-lift)+64px)] flex items-center gap-2"
    >
      {treat === 'marshmallow' && <RoastGauge />}
      <IconButton
        label={treat === 'cocoa' ? '마시기' : '먹기'}
        data-ui
        className="pointer-events-auto relative bg-glass-strong"
        onClick={eatTreat}
      >
        {treat === 'cocoa' ? <Coffee /> : <Cookie />}
        {onKey && <KeyHint>E</KeyHint>}
      </IconButton>
      <IconButton
        label={treat === 'cocoa' ? '핫초코 치우기' : '마시멜로 치우기'}
        data-ui
        className="pointer-events-auto"
        onClick={stowTreat}
      >
        <X />
      </IconButton>
    </div>
  );
}

/** 구워진 정도. 값은 씬이 매 프레임 요소에 직접 쓴다 */
function RoastGauge() {
  const root = useRef<HTMLDivElement>(null);
  const needle = useRef<HTMLDivElement>(null);
  const caption = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (!root.current || !needle.current || !caption.current) return;
    return bindRoastGauge({
      root: root.current,
      needle: needle.current,
      caption: caption.current,
    });
  }, []);
  const { from, to } = ROAST_GOLDEN;
  return (
    <div
      ref={root}
      data-roast="raw"
      className="group flex w-28 flex-col gap-1 rounded-ui bg-glass-strong px-2 py-1.5"
    >
      <p
        ref={caption}
        className="text-center text-caption font-extrabold text-fg group-data-[roast=burnt]:text-hot group-data-[roast=golden]:text-accent"
      />
      <div className="relative h-3 rounded-full bg-[linear-gradient(90deg,#fffaf0,#ffeec6_28%,#f0b862_50%,#c67a34_75%,#5f351c_88%,#1c1412)]">
        <div
          className="absolute -inset-y-0.5 rounded-chip border-2 border-accent"
          style={{ left: `${from}%`, width: `${to - from}%` }}
        />
        <div ref={needle} className="absolute inset-0">
          <div className="absolute -inset-y-1 -left-0.5 w-1 rounded-full bg-fg shadow-[0_0_0_1px_rgb(0_0_0/0.7)]" />
        </div>
      </div>
    </div>
  );
}
