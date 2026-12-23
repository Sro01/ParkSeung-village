import type { MapId, RoomKind } from '@psv/shared';
import { create } from 'zustand';
import type { CloseReason, ConnectionStatus } from '@/net/room';

export interface ChatEntry {
  key: number;
  /** 보낸 주민의 공개 id */
  from: string;
  /** 받은 순간의 닉네임(나간 뒤에도 남는다) */
  name: string;
  text: string;
  kind: 'phrase' | 'chat';
}

/** UI가 읽는 방 요약. 주민 위치처럼 프레임마다 바뀌는 값은 넣지 않는다(샌드박스 씬이 방 핸들에서 직접 읽는다) */
export interface RoomSummary {
  status: 'idle' | ConnectionStatus;
  /** 마지막으로 방이 닫힌 이유(로비가 안내한다). 내가 나간 경우는 null */
  closeReason: Exclude<CloseReason, 'left'> | null;
  kind: RoomKind | null;
  mapId: MapId | null;
  /** 친구 마을 정규화 코드 */
  code: string | null;
  channelLabel: string;
  selfId: string | null;
  /** 공개 id → 닉네임 */
  residents: Readonly<Record<string, string>>;
  playerCount: number;
  revealed: boolean;
  /** 마을에 생긴 장식 수(공개 채널은 늘 전부) */
  decorationCount: number;
  chatLog: readonly ChatEntry[];
  /** 숨긴 주민의 공개 id. 공개 id가 방마다 바뀌어 저장할 수 없으므로 이 방에 있는 동안만 유지한다 */
  blocked: readonly string[];
}

export const EMPTY_ROOM: RoomSummary = {
  status: 'idle',
  closeReason: null,
  kind: null,
  mapId: null,
  code: null,
  channelLabel: '',
  selfId: null,
  residents: {},
  playerCount: 0,
  revealed: false,
  decorationCount: 0,
  chatLog: [],
  blocked: [],
};

export const useRoomStore = create<RoomSummary>()(() => ({ ...EMPTY_ROOM }));
