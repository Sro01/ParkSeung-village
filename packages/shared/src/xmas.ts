import type { MapId } from './ids';

/** 크리스마스 이벤트가 끝나는 순간(2026-12-31 23:59:59.999 KST 다음) */
export const XMAS_ENDS_AT = Date.parse('2027-01-01T00:00:00+09:00');

/** 이벤트 동안만 열리는 맵 */
export const EVENT_MAP: MapId = 'xmas';

/** 이벤트 맵이 열려 있는지. 입장과 방 닫기는 서버가 이 판단으로 정하고, 클라이언트는 입구를 숨기는 데만 쓴다 */
export function isXmasOpen(nowMs: number, endsAt = XMAS_ENDS_AT): boolean {
  return nowMs < endsAt;
}
