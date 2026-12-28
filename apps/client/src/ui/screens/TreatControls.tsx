import { ROAST_GOLDEN } from '@psv/shared';
import { Coffee, Cookie } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { useActTarget, useCatStore, useFloatsCovered } from '@/store/cat';
import { hudBlockRef } from '@/store/hud';
import { bindRoastGauge, eatTreat } from '@/store/treats';
import { FanButton } from './FanButton';

/** 간식을 든 동안 부채꼴 가운데 자리(던지기 대신)의 먹기·마시기 버튼과 그 왼쪽의 굽기 게이지 */
export function TreatControls() {
  const treat = useCatStore((s) => s.status.treat);
  const onKey = useActTarget() === 'treat';
  if (useFloatsCovered() || !treat) return null;
  const cocoa = treat === 'cocoa';
  return (
    <>
      {!cocoa && (
        <div className="fan-slot absolute size-(--fan-size) [--fan-at:var(--fan-middle)]">
          {/* 부채꼴 칸(--fan-extent)을 막 벗어난 왼쪽 */}
          <div ref={hudBlockRef} className="absolute top-1/2 right-full mr-8 -translate-y-1/2">
            <RoastGauge />
          </div>
        </div>
      )}
      <FanButton
        slot="middle"
        label={cocoa ? '핫초코 마시기' : '마시멜로 먹기'}
        keyHint={onKey ? 'E' : undefined}
        onClick={eatTreat}
      >
        {cocoa ? <Coffee aria-hidden /> : <Cookie aria-hidden />}
      </FanButton>
    </>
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
