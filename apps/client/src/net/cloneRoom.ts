import type {
  CloneCatView,
  CloneClientMessages,
  CloneMemberView,
  CloneRoomInfo,
  CloneServerMessages,
} from '@psv/shared';
import type { Pose } from './interpolation';
import type { CloseReason, ConnectionStatus, MapLike } from './room';

/** SDK가 만든 "분신 씅질이" 방 상태(읽기 전용으로 쓴다) */
export interface CloneStateView extends CloneRoomInfo {
  /** 키 = CloneCatView.id */
  cats: MapLike<CloneCatView>;
  /** 키 = CloneMemberView.id */
  members: MapLike<CloneMemberView>;
}

/** 다시 붙으면 서버가 또 보내 주는, 나에게만 온 값의 마지막 것 */
export interface ClonePrivate {
  /** 구경꾼이면 null */
  readonly self: CloneServerMessages['self'] | null;
  readonly ack: CloneServerMessages['ack'] | null;
  /** 탈락하기 전에는 null */
  readonly identities: CloneServerMessages['identities'] | null;
  readonly result: CloneServerMessages['result'] | null;
}

export interface CloneRoomHandle {
  readonly code: string;
  /** 내 공개 id(= 방 상태 members의 키). 씅질이 id가 아니다 */
  readonly sessionId: string;
  readonly state: CloneStateView;
  /** 지금 판(state.matchId)의 것만 준다. 새 판이 시작하면 모두 null부터 */
  readonly mine: ClonePrivate;
  readonly status: ConnectionStatus;
  /**
   * input의 seq는 핸들이 붙이고, 붙인 값을 돌려준다. 끊겨서 보내지 못했으면 null이고 핸들은 쌓아 두지 않는다.
   * 다시 붙으면(status가 connected로 바뀌면) 장면이 지금 누르고 있는 것을 act 없이 한 번 다시 보낸다
   */
  sendInput(input: Omit<CloneClientMessages['input'], 'seq'>): number | null;
  send<K extends Exclude<keyof CloneClientMessages, 'input'>>(
    type: K,
    payload: CloneClientMessages[K],
  ): void;
  onEvent<K extends keyof CloneServerMessages>(
    type: K,
    cb: (payload: CloneServerMessages[K]) => void,
  ): () => void;
  /** 공개 상태가 새로 올 때마다(한 틱에 한 번). 부를 때 state는 이미 새것이다 */
  onPatch(cb: () => void): () => void;
  /** connected는 sendInput이 바로 나갈 수 있게 된 뒤에 알린다 */
  onStatus(cb: (status: ConnectionStatus, reason?: CloseReason) => void): () => void;
  /** 씅질이의 100ms 전 보간 위치(renderTimeMs = performance.now()). 없는 씅질이면 null */
  sample(catId: string, renderTimeMs: number): Pose | null;
  leave(): Promise<void>;
}
