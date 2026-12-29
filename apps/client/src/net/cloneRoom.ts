import {
  CLONE_ROOM,
  normalizeCode,
  VILLAGE_CODE_LENGTH,
  type CloneCatView,
  type CloneClientMessages,
  type CloneJoinOptions,
  type CloneMemberView,
  type CloneRoomInfo,
  type CloneServerMessages,
} from '@psv/shared';
import { createInterpolator, type Pose } from './interpolation';
import {
  checkProtocol,
  getClient,
  keepSeat,
  takeSeat,
  type CloseReason,
  type ConnectionStatus,
  type MapLike,
} from './room';
import { cloneToken } from './roomToken';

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

/** 첫 상태가 오기 전 */
const EMPTY_STATE: CloneStateView = {
  phase: 'lobby',
  matchId: '',
  map: '',
  pick: '',
  tick: 0,
  cats: new Map(),
  members: new Map(),
};

/**
 * `clone` 방에 들어간다. 같은 마을의 재접속 토큰이 있으면 그 자리로 돌아간다. 실패는 마을 입장처럼 JoinError(reason)로 던진다
 */
export async function joinClone(opts: CloneJoinOptions): Promise<CloneRoomHandle> {
  await checkProtocol();
  const code = normalizeCode(opts.code, VILLAGE_CODE_LENGTH) ?? opts.code;
  const join = () => rawJoin(opts);
  const reconnect = (token: string) => getClient().reconnect<CloneStateView>(token);
  const saved = cloneToken.read();
  // 이전 코드로 사람이 바뀌었으면 옛 사람의 자리로 돌아가지 않는다
  const mine = saved && saved.playerId === opts.playerId && saved.code === code;
  const first = await takeSeat(mine ? saved.token : null, cloneToken.clear, reconnect, join);
  return createCloneHandle(first, code, opts.playerId, reconnect, join);
}

function rawJoin(opts: CloneJoinOptions) {
  return getClient().joinOrCreate<CloneStateView>(CLONE_ROOM, opts);
}

type SdkRoom = Awaited<ReturnType<typeof rawJoin>>;
type Listener = (payload: never) => void;

function createCloneHandle(
  first: SdkRoom,
  code: string,
  playerId: string,
  reconnect: (token: string) => Promise<SdkRoom>,
  rejoin: () => Promise<SdkRoom>,
): CloneRoomHandle {
  let room = first;
  let view = EMPTY_STATE;
  let matchId = '';
  let seq = 0;
  let self: ClonePrivate['self'] = null;
  let ack: ClonePrivate['ack'] = null;
  let identities: ClonePrivate['identities'] = null;
  let result: ClonePrivate['result'] = null;
  const interp = createInterpolator();
  const tracked = new Set<string>();
  const eventListeners = new Map<string, Set<Listener>>();
  const patchListeners = new Set<() => void>();

  function onState(next: CloneStateView): void {
    // 다시 붙는 중의 빈 상태는 버리고 마지막으로 온전했던 것을 보여 준다
    if (!next.members) return;
    view = next;
    if (next.matchId !== matchId) {
      matchId = next.matchId;
      ack = null;
    }
    const now = performance.now();
    next.cats.forEach((c, id) => {
      tracked.add(id);
      interp.push(id, now, c);
    });
    for (const id of tracked) {
      if (next.cats.get(id)) continue;
      tracked.delete(id);
      interp.remove(id);
    }
    for (const cb of patchListeners) cb();
  }

  function onMessage(type: string | number, payload: unknown): void {
    if (type === 'self') self = payload as CloneServerMessages['self'];
    else if (type === 'ack') ack = payload as CloneServerMessages['ack'];
    else if (type === 'identities') identities = payload as CloneServerMessages['identities'];
    else if (type === 'result') result = payload as CloneServerMessages['result'];
    for (const cb of eventListeners.get(String(type)) ?? []) (cb as (p: unknown) => void)(payload);
  }

  const keeper = keepSeat(first, {
    token: cloneToken,
    save: (token) => cloneToken.write({ token, code, playerId, savedAt: Date.now() }),
    reconnect,
    rejoin,
    listen(r) {
      room = r;
      r.onStateChange((s) => onState(s));
      r.onMessage('*', onMessage);
    },
    // 자리를 잃고 새로 들어가면 옛 판의 내 값은 내 것이 아니다. 자리가 남았으면 서버가 다시 보낸다
    forget() {
      self = ack = identities = result = null;
      tracked.clear();
      interp.clear();
    },
  });

  const ofThisMatch = <T extends { matchId: string }>(v: T | null): T | null =>
    v && v.matchId === view.matchId ? v : null;

  return {
    code,
    get sessionId() {
      return room.sessionId;
    },
    get state() {
      return view;
    },
    get mine() {
      return {
        self: ofThisMatch(self),
        ack,
        identities: ofThisMatch(identities),
        result: ofThisMatch(result),
      };
    },
    get status() {
      return keeper.status;
    },
    sendInput(input) {
      // SDK는 끊긴 동안 보낸 것을 쌓았다가 한꺼번에 보낸다
      if (keeper.status !== 'connected' || !room.connection.isOpen) return null;
      const sent = seq++;
      room.send('input', { ...input, seq: sent });
      return sent;
    },
    send: (type, payload) => room.send(type, payload),
    onEvent(type, cb) {
      const set = eventListeners.get(type) ?? new Set<Listener>();
      eventListeners.set(type, set);
      set.add(cb as Listener);
      return () => set.delete(cb as Listener);
    },
    onPatch(cb) {
      patchListeners.add(cb);
      return () => patchListeners.delete(cb);
    },
    onStatus: (cb) =>
      keeper.onStatus((status, reason) => {
        // SDK는 onReconnect를 부른 뒤에 입장 확인을 보낸다. 그 뒤에 알려야 바로 보낼 수 있다
        if (status === 'connected') queueMicrotask(() => cb(status, reason));
        else cb(status, reason);
      }),
    sample: (catId, renderTimeMs) => interp.sample(catId, renderTimeMs),
    leave: keeper.leave,
  };
}
