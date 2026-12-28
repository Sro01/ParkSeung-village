import { roastOf, type Roast } from '@psv/game-core';
import type { TreatKind } from '@psv/shared';
import type { RoomHandle } from '@/net/room';
import { treatLine } from './treatRules';

// 연타하면 받기의 답이 오자마자 날것을 먹어 버린다
const EAT_GUARD_MS = 500;

let handle: RoomHandle | null = null;
let takenAt = -Infinity;

/** 방에 들어가면 먹은 결과를 안내로 잇는다. 반환값은 해제 */
export function bindTreats(h: RoomHandle, showToast: (text: string) => void): () => void {
  handle = h;
  const off = h.onEvent('treatEaten', (m) => {
    const line = m.from === h.sessionId ? treatLine(m) : null;
    if (line) showToast(line);
  });
  return () => {
    off();
    if (handle === h) handle = null;
  };
}

export function takeTreat(kind: TreatKind): void {
  takenAt = performance.now();
  handle?.send('takeTreat', { kind });
}

/** 한 입(모금) */
export function eatTreat(): void {
  if (performance.now() - takenAt >= EAT_GUARD_MS) handle?.send('eatTreat', {});
}

export function stowTreat(): void {
  handle?.send('stowTreat', {});
}

// ---- 굽기 게이지: 화면이 요소를 걸어 두면 씬이 매 프레임 직접 쓴다 ----

export interface RoastGaugeSlots {
  /** data-roast로 색이 바뀐다 */
  root: HTMLElement;
  /** 0~100%로 왼쪽에서 밀리는 바늘 */
  needle: HTMLElement;
  caption: HTMLElement;
}

const ROAST_NAMES: Readonly<Record<Roast, string>> = {
  raw: '굽는 중',
  golden: '노릇노릇!',
  burnt: '탄다!',
};

let gauge: RoastGaugeSlots | null = null;
let drawn: { left: number; roast: Roast } | null = null;

export function bindRoastGauge(slots: RoastGaugeSlots): () => void {
  gauge = slots;
  drawn = null;
  return () => {
    if (gauge === slots) gauge = null;
  };
}

export function drawRoast(level: number): void {
  if (!gauge) return;
  const left = Math.round(level * 5) / 5;
  const roast = roastOf(level);
  if (drawn?.left !== left) gauge.needle.style.transform = `translateX(${left}%)`;
  if (drawn?.roast !== roast) {
    gauge.root.dataset.roast = roast;
    gauge.caption.textContent = ROAST_NAMES[roast];
  }
  if (drawn) {
    drawn.left = left;
    drawn.roast = roast;
  } else drawn = { left, roast };
}
