import type { MapId, RoomKind } from '@psv/shared';

/** sessionStorage(탭마다 따로): 재접속 토큰과 그 방 조건. 탭을 닫으면 사라진다 */
export const ROOM_TOKEN_KEY = 'psv.room.v1';

export interface SavedToken {
  /** SDK `room.reconnectionToken`(roomId:token) */
  token: string;
  kind: RoomKind;
  map: MapId;
  code: string | null;
  /** 마이룸이면 들어간 집(homeId). null = 내 집이거나 마이룸이 아님 */
  home: string | null;
  /** 이 자리의 주인. 이전 코드로 사람이 바뀌면 쓰지 않는다 */
  playerId: string;
  /** 마지막으로 살아 있던 시각(입장·재접속·탭 가림) */
  savedAt: number;
}

/** "분신 씅질이" 방의 토큰. 마을 것과 키가 달라 서로 지우지 않는다 */
export const CLONE_TOKEN_KEY = 'psv.clone.v1';

export type SavedCloneToken = Pick<SavedToken, 'token' | 'playerId' | 'savedAt'> & { code: string };

function tokenSlot<T extends { savedAt: number }>(key: string) {
  const read = (): T | null => {
    try {
      const raw = sessionStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  };
  const write = (saved: T): void => {
    try {
      sessionStorage.setItem(key, JSON.stringify(saved));
    } catch {
      // 저장소가 막힌 브라우저는 새로고침 뒤 재접속만 못 한다
    }
  };
  return {
    read,
    write,
    /** 탭이 가려지거나 닫힐 때: 새로고침 뒤 자동 복귀 판단의 기준 시각을 지금으로 */
    touch(): void {
      const saved = read();
      if (saved) write({ ...saved, savedAt: Date.now() });
    },
    clear(): void {
      try {
        sessionStorage.removeItem(key);
      } catch {
        // 위와 같음
      }
    },
    /** 새로고침 직전(유예 안)에 남긴 것 */
    fresh(graceMs: number, nowMs = Date.now()): T | null {
      const saved = read();
      return saved && nowMs - saved.savedAt <= graceMs ? saved : null;
    },
  };
}

export const villageToken = tokenSlot<SavedToken>(ROOM_TOKEN_KEY);
export const cloneToken = tokenSlot<SavedCloneToken>(CLONE_TOKEN_KEY);

/** 새로고침 직전(유예 안)에 머물던 방. 앱 시작 때 자동으로 다시 들어갈지 판단한다 */
export function resumableRoom(
  graceMs: number,
  nowMs = Date.now(),
): Pick<SavedToken, 'kind' | 'map' | 'code' | 'home'> | null {
  const saved = villageToken.fresh(graceMs, nowMs);
  if (!saved) return null;
  return { kind: saved.kind, map: saved.map, code: saved.code, home: saved.home };
}
