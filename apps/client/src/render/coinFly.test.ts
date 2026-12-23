import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { flyCoins } from './coinFly';

const coinChime = vi.hoisted(() => vi.fn());
vi.mock('@/audio/audio', () => ({ coinChime }));

const hud = `<span data-coin-chip></span><div data-coin-source="action"></div><div data-coin-layer></div>`;
const fx = (kind: 'coin' | 'plus') =>
  Array.from(document.querySelectorAll<HTMLElement>(`[data-coin-fx="${kind}"]`));
let running: { onfinish: (() => void) | null; oncancel: (() => void) | null }[];

const fly = (amount: number) => {
  flyCoins('action', amount);
  vi.advanceTimersByTime(20);
};

beforeEach(() => {
  vi.useFakeTimers();
  coinChime.mockClear();
  running = [];
  // jsdom에는 animate가 없다
  HTMLElement.prototype.animate = vi.fn(() => {
    const animation = { onfinish: null, oncancel: null };
    running.push(animation);
    return animation as unknown as Animation;
  });
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('flyCoins', () => {
  test('코인 몇 개와 +N을 HUD 안에 만들고, 끝나면 지운다. 연달아 받아도 남지 않는다', () => {
    document.body.innerHTML = hud;
    fly(5);
    fly(7);
    expect(fx('coin')).toHaveLength(10);
    expect(fx('plus').map((el) => el.textContent)).toEqual(['+5', '+7']);
    expect(fx('coin')[0]?.closest('[data-coin-layer]')).toBeTruthy();
    expect(fx('coin')[0]?.className).toContain('pointer-events-none');
    expect(coinChime).toHaveBeenCalledTimes(2);
    for (const a of running) a.onfinish?.();
    expect(document.querySelectorAll('[data-coin-fx]')).toHaveLength(0);
  });

  test('연출이 취소되거나 animate가 실패해도 요소가 남지 않는다', () => {
    document.body.innerHTML = hud;
    fly(2);
    for (const a of running) a.oncancel?.();
    expect(document.querySelectorAll('[data-coin-fx]')).toHaveLength(0);
    HTMLElement.prototype.animate = () => {
      throw new Error('animate');
    };
    expect(() => fly(2)).toThrow('animate');
    expect(document.querySelectorAll('[data-coin-fx]')).toHaveLength(0);
  });

  test('받은 곳이 없으면 +N만 띄운다', () => {
    document.body.innerHTML = hud;
    flyCoins('card', 2);
    vi.advanceTimersByTime(20);
    expect(fx('coin')).toHaveLength(0);
    expect(fx('plus')).toHaveLength(1);
  });

  test('칩이 없는 화면에서는 소리도 연출도 없다', () => {
    fly(5);
    expect(coinChime).not.toHaveBeenCalled();
    expect(document.body.childElementCount).toBe(0);
  });

  test('움직임 줄이기면 소리만 내고 아무것도 날리지 않는다', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
    }));
    document.body.innerHTML = hud;
    fly(5);
    expect(document.querySelectorAll('[data-coin-fx]')).toHaveLength(0);
    expect(coinChime).toHaveBeenCalledTimes(1);
  });
});
