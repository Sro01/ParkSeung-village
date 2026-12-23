import { coinChime } from '@/audio/audio';

/** 씅코인을 준 곳: 오른쪽 아래 행동 버튼(석상)·친밀도 단계 상승 카드. 화면의 `data-coin-source`와 같은 값 */
export type CoinSource = 'action' | 'card';

const FLY_MS = 600;
const STAGGER_MS = 80;
const PLUS_MS = 1100;
// 단계 보너스는 더 많을 수 있지만 날아가는 코인은 이만큼까지만 그린다
const MAX_COINS = 5;

/**
 * 받은 곳에서 위쪽 `🪙` 칩(`data-coin-chip`)으로 코인을 날리고 칩 아래에 `+N`을 띄운다.
 * 칩이 없는 화면(꾸미기·연출·미니게임)에서는 소리까지 아무것도 하지 않는다.
 * 만든 요소는 HUD의 `data-coin-layer` 안에 두어 그 화면이 바뀌면 함께 사라진다.
 */
export function flyCoins(source: CoinSource, amount: number): void {
  // 축하 카드는 이 호출 뒤에 그려지고 칩 폭도 늘 수 있어 다음 프레임에 잰다
  requestAnimationFrame(() => {
    const chip = document.querySelector('[data-coin-chip]');
    const layer = document.querySelector('[data-coin-layer]');
    if (!chip || !layer) return;
    coinChime();
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    // 가운데로 보내면 숫자를 가리므로 칩 글자 맨 앞의 🪙 자리에 내려앉는다
    const box = chip.getBoundingClientRect();
    const to = { x: box.left + box.height / 2, y: box.top + box.height / 2 };
    const origin = document.querySelector(`[data-coin-source="${source}"]`);
    if (origin) {
      const from = center(origin);
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const count = Math.min(amount, MAX_COINS);
      for (let i = 0; i < count; i++) {
        // 코인마다 가운데를 조금씩 벌려 한 줄로 겹치지 않게
        const spread = (i - (count - 1) / 2) * 24;
        spawn(
          layer,
          from,
          { kind: 'coin', text: '🪙', className: 'text-title' },
          [
            { opacity: 0, transform: 'translate(0px, 0px) scale(0.6)' },
            {
              opacity: 1,
              transform: `translate(${dx * 0.35 + spread}px, ${dy * 0.35 - spread}px) scale(1.3)`,
              offset: 0.35,
            },
            { opacity: 1, transform: `translate(${dx}px, ${dy}px) scale(0.7)` },
          ],
          { duration: FLY_MS, delay: i * STAGGER_MS, easing: 'ease-in', fill: 'both' },
        );
      }
    }
    spawn(
      layer,
      { x: to.x, y: box.bottom + 14 },
      {
        kind: 'plus',
        text: `+${amount}`,
        className: 'text-title font-extrabold text-accent text-shadow-scene',
      },
      [
        { opacity: 0, transform: 'translateY(8px) scale(0.6)' },
        { opacity: 1, transform: 'translateY(0) scale(1.3)', offset: 0.25 },
        { opacity: 1, transform: 'translateY(0) scale(1)', offset: 0.75 },
        { opacity: 0, transform: 'translateY(-8px) scale(1)' },
      ],
      // 첫 코인이 칩에 닿을 때 뜬다
      { duration: PLUS_MS, delay: origin ? FLY_MS : 0, easing: 'ease-out', fill: 'both' },
    );
  });
}

function center(el: Element): { x: number; y: number } {
  const box = el.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

function spawn(
  layer: Element,
  at: { x: number; y: number },
  look: { kind: 'coin' | 'plus'; text: string; className: string },
  keyframes: Keyframe[],
  timing: KeyframeAnimationOptions,
): void {
  const el = document.createElement('span');
  el.dataset.coinFx = look.kind;
  el.setAttribute('aria-hidden', 'true');
  el.textContent = look.text;
  el.className = `pointer-events-none fixed z-(--z-effect) -translate-x-1/2 -translate-y-1/2 ${look.className}`;
  el.style.left = `${at.x}px`;
  el.style.top = `${at.y}px`;
  // animate가 예외를 던져도 요소가 남지 않게 만든 뒤에 붙인다
  const animation = el.animate(keyframes, timing);
  animation.onfinish = animation.oncancel = () => el.remove();
  layer.append(el);
}
