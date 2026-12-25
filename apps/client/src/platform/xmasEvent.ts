import { isXmasOpen, XMAS_ENDS_AT } from '@psv/shared';
import { useSyncExternalStore } from 'react';

const override = Date.parse(import.meta.env.VITE_XMAS_ENDS_AT ?? '');
/** 이벤트가 끝나는 시각. 개발·e2e에서는 VITE_XMAS_ENDS_AT(ISO)로 바꾼다 */
const ENDS_AT = Number.isNaN(override) ? XMAS_ENDS_AT : override;

// setTimeout은 24.8일을 넘기면 바로 불리고 기기가 잠들면 늦으므로 짧게 끊어 다시 본다
const RECHECK_MS = 60_000;

export const xmasOpen = (nowMs = Date.now()): boolean => isXmasOpen(nowMs, ENDS_AT);

function onEnd(changed: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = () => {
    const left = ENDS_AT - Date.now();
    if (left <= 0) changed();
    else timer = setTimeout(wait, Math.min(left, RECHECK_MS));
  };
  wait();
  return () => clearTimeout(timer);
}

/** 이벤트 입구를 보일지. 켜 둔 채 끝나는 시각을 넘기면 다시 그려진다 */
export const useXmasOpen = (): boolean => useSyncExternalStore(onEnd, () => xmasOpen());
