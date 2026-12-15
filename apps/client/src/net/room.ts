import { Client } from '@colyseus/sdk';
import {
  normalizeCode,
  ROOM_CLOSE_REPLACED,
  ROOM_JOIN_ERRORS,
  SHARED_VERSION,
  VILLAGE_CODE_LENGTH,
  VILLAGE_ROOM,
  type CatMood,
  type CatStateName,
  type ClientMessages,
  type ExclusiveInteractionId,
  type Gender,
  type JoinOptions,
  type MapId,
  type RoomJoinError,
  type RoomKind,
  type ServerMessages,
} from '@psv/shared';
import { serverUrl } from './api';
import { clearToken, readToken, touchToken, writeToken } from './roomToken';
import { createInterpolator, createMoveThrottle, type Pose } from './interpolation';

export type { Pose } from './interpolation';
export { ROOM_TOKEN_KEY } from './roomToken';

/** 서버 `PlayerState`를 읽은 복사본(공개 id = 세션 id). 위치는 sample()로 보간해서 읽는다 */
export interface PlayerView {
  id: string;
  nickname: string;
  gender: Gender;
  outfitTop: string;
  outfitBottom: string;
  /** '' = 모자 없음 */
  outfitHat: string;
  level: number;
  x: number;
  z: number;
  ry: number;
  chased: boolean;
  exclusive: '' | ExclusiveInteractionId;
  emote: string;
  /** 서버 시각(ms). 같은 이모티콘을 다시 써도 바뀐다 */
  emoteAt: number;
}

export interface CatView {
  x: number;
  z: number;
  ry: number;
  state: CatStateName;
  targetId: string;
  mood: CatMood;
}

interface MapLike<V> {
  get(key: string): V | undefined;
  forEach(cb: (value: V, key: string) => void): void;
  readonly size: number;
}

/** SDK가 서버 스키마를 받아 만든 방 상태(읽기 전용으로 쓴다) */
export interface RoomStateView {
  players: MapLike<PlayerView>;
  cat: CatView | undefined;
  decorations: Iterable<string>;
  revealed: boolean;
  channelLabel: string;
}

/** on(name, cb)로 받는 방 상태 변화. 위치 변화는 여기로 오지 않는다(sample로 읽는다) */
export interface RoomStateEvents {
  /** 구독하는 순간 이미 있던 주민도 하나씩 온다 */
  playerAdd: PlayerView;
  playerRemove: string;
  /** 위치를 뺀 칸(닉네임·옷·단계·추격·독점·이모티콘)이 바뀜 */
  playerChange: PlayerView;
  /** 씅질이 상태·대상·기분이 바뀜(위치 제외) */
  cat: CatView;
  decorations: readonly string[];
  revealed: boolean;
  channelLabel: string;
  /** 내 공개 id. 새로 입장해 방을 갈아타면 바뀐다 */
  self: string;
}

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'closed';
/** left: 내가 나감 / replaced: 다른 기기·탭에서 같은 주민으로 들어와 밀려남 / lost: 다시 붙지 못함 */
export type CloseReason = 'left' | 'replaced' | 'lost';
/** 서버가 거절한 이유(`RoomJoinError`) + 클라이언트 쪽 실패 */
export type JoinFailure = RoomJoinError | 'NETWORK' | 'OUTDATED' | 'SERVER';

const isRoomJoinError = (m: string): m is RoomJoinError => Object.hasOwn(ROOM_JOIN_ERRORS, m);

export class JoinError extends Error {
  readonly reason: JoinFailure;
  constructor(reason: JoinFailure) {
    super(reason);
    this.name = 'JoinError';
    this.reason = reason;
  }
}

export interface RoomHandle {
  readonly kind: RoomKind;
  readonly map: MapId;
  /** 친구 마을 정규화 코드(공개 채널은 null) */
  readonly code: string | null;
  /** 내 공개 id(= 방 상태 players의 키) */
  readonly sessionId: string;
  readonly state: RoomStateView;
  readonly status: ConnectionStatus;
  send<K extends keyof ClientMessages>(type: K, payload: ClientMessages[K]): void;
  /** 서버→클라 메시지. messages.ts의 ServerMessages에 이름이 더해지면 그대로 쓸 수 있다 */
  onEvent<K extends keyof ServerMessages>(
    type: K,
    cb: (payload: ServerMessages[K]) => void,
  ): () => void;
  on<K extends keyof RoomStateEvents>(name: K, cb: (value: RoomStateEvents[K]) => void): () => void;
  onStatus(cb: (status: ConnectionStatus, reason?: CloseReason) => void): () => void;
  /** 매 프레임 내 위치를 넘긴다. 80ms 간격·바뀐 값만 move로 나간다 */
  setLocalPose(pose: Pose, nowMs?: number): void;
  /** 원격 주민의 100ms 전 보간 위치(renderTimeMs = performance.now()) */
  sample(id: string, renderTimeMs: number): Pose | null;
  sampleCat(renderTimeMs: number): Pose | null;
  leave(): Promise<void>;
}

const EMPTY_STATE: RoomStateView = {
  players: new Map(),
  cat: undefined,
  decorations: [],
  revealed: false,
  channelLabel: '',
};

const HEALTH_TIMEOUT_MS = 5000;
const PING_TIMEOUT_MS = 3000;
const REJOIN_ATTEMPTS = 3;
const REJOIN_DELAY_MS = 1500;
const CONSENTED = 4000;
const CAT_ID = '\u0000cat';

type SdkRoom = Awaited<ReturnType<typeof rawJoin>>;

let client: Client | null = null;
let protocolChecked = false;

function getClient(): Client {
  client ??= new Client(serverUrl());
  return client;
}

function rawJoin(c: Client, opts: JoinOptions) {
  return c.joinOrCreate<RoomStateView>(VILLAGE_ROOM, opts);
}

function roomCode(opts: JoinOptions): string | null {
  return opts.kind === 'friend' ? normalizeCode(opts.code ?? '', VILLAGE_CODE_LENGTH) : null;
}

function saveToken(token: string, opts: JoinOptions): void {
  writeToken({ token, kind: opts.kind, map: opts.map, code: roomCode(opts), savedAt: Date.now() });
}

export function joinFailureOf(e: unknown): JoinFailure {
  if (e instanceof JoinError) return e.reason;
  if (e instanceof Error) {
    if (isRoomJoinError(e.message)) return e.message;
    if (typeof (e as { code?: unknown }).code === 'number') return 'SERVER';
  }
  return 'NETWORK';
}

async function checkProtocol(): Promise<void> {
  if (protocolChecked) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
  let body: unknown;
  try {
    const res = await fetch(`${serverUrl()}/health`, { signal: controller.signal });
    body = await res.json();
  } catch {
    throw new JoinError('NETWORK');
  } finally {
    clearTimeout(timer);
  }
  const protocol = (body as { protocol?: unknown } | null)?.protocol;
  if (protocol !== SHARED_VERSION) throw new JoinError('OUTDATED');
  protocolChecked = true;
}

/** 같은 방 조건으로 남긴 토큰이 있으면 그 자리로 재접속, 안 되면 새로 입장 */
async function connect(opts: JoinOptions): Promise<SdkRoom> {
  const saved = readToken();
  if (
    saved &&
    saved.kind === opts.kind &&
    saved.map === opts.map &&
    saved.code === roomCode(opts)
  ) {
    try {
      return await getClient().reconnect<RoomStateView>(saved.token);
    } catch {
      clearToken();
    }
  }
  try {
    return await rawJoin(getClient(), opts);
  } catch (e) {
    throw new JoinError(joinFailureOf(e));
  }
}

function playerView(p: PlayerView): PlayerView {
  // 스키마 인스턴스의 칸은 접근자라 펼치기로는 복사되지 않는다
  return {
    id: p.id,
    nickname: p.nickname,
    gender: p.gender,
    outfitTop: p.outfitTop,
    outfitBottom: p.outfitBottom,
    outfitHat: p.outfitHat,
    level: p.level,
    x: p.x,
    z: p.z,
    ry: p.ry,
    chased: p.chased,
    exclusive: p.exclusive,
    emote: p.emote,
    emoteAt: p.emoteAt,
  };
}

const playerKey = (p: PlayerView) =>
  [
    p.nickname,
    p.gender,
    p.outfitTop,
    p.outfitBottom,
    p.outfitHat,
    p.level,
    p.chased,
    p.exclusive,
    p.emote,
    p.emoteAt,
  ].join('\u0000');

const catView = (c: CatView): CatView => ({
  x: c.x,
  z: c.z,
  ry: c.ry,
  state: c.state,
  targetId: c.targetId,
  mood: c.mood,
});
const catKey = (c: CatView) => `${c.state}\u0000${c.targetId}\u0000${c.mood}`;

type Listener = (value: never) => void;

/**
 * `village` 방에 들어간다. 입장 전에 서버 프로토콜 버전을 확인하고(다르면 OUTDATED),
 * 같은 조건의 재접속 토큰이 있으면 그 자리로 돌아간다. 실패는 JoinError(reason)로 던진다.
 */
export async function joinVillage(opts: JoinOptions): Promise<RoomHandle> {
  await checkProtocol();
  return createHandle(await connect(opts), opts);
}

function createHandle(first: SdkRoom, opts: JoinOptions): RoomHandle {
  let room = first;
  let status: ConnectionStatus = 'connected';
  let leaving = false;
  let recovering = false;
  let seenState = false;

  const known = new Map<string, { view: PlayerView; key: string }>();
  let cat: { view: CatView; key: string } | null = null;
  let decorations: readonly string[] = [];
  let decorationsKey = '';
  let revealed = false;
  let channelLabel = '';

  const stateListeners = new Map<keyof RoomStateEvents, Set<Listener>>();
  const eventListeners = new Map<string, Set<Listener>>();
  const statusListeners = new Set<(s: ConnectionStatus, r?: CloseReason) => void>();
  const interp = createInterpolator();
  const mover = createMoveThrottle((pose) => room.send('move', pose));

  function emit<K extends keyof RoomStateEvents>(name: K, value: RoomStateEvents[K]): void {
    for (const cb of stateListeners.get(name) ?? []) (cb as (v: RoomStateEvents[K]) => void)(value);
  }

  function setStatus(next: ConnectionStatus, reason?: CloseReason): void {
    if (status === 'closed' || status === next) return;
    status = next;
    for (const cb of statusListeners) cb(next, reason);
  }

  function onState(s: RoomStateView): void {
    const now = performance.now();
    const firstState = !seenState;
    seenState = true;
    const present = new Set<string>();
    s.players.forEach((p, id) => {
      present.add(id);
      interp.push(id, now, p);
      const prev = known.get(id);
      const key = playerKey(p);
      if (!prev) {
        const view = playerView(p);
        known.set(id, { view, key });
        if (id === room.sessionId) mover.reset(p);
        emit('playerAdd', view);
      } else if (prev.key !== key) {
        const view = playerView(p);
        known.set(id, { view, key });
        emit('playerChange', view);
      }
    });
    for (const id of [...known.keys()]) {
      if (present.has(id)) continue;
      known.delete(id);
      interp.remove(id);
      emit('playerRemove', id);
    }

    if (s.cat) {
      interp.push(CAT_ID, now, s.cat);
      const key = catKey(s.cat);
      if (cat?.key !== key) {
        cat = { view: catView(s.cat), key };
        emit('cat', cat.view);
      }
    }
    const decos = Array.from(s.decorations);
    const dKey = decos.join('\u0000');
    if (firstState || dKey !== decorationsKey) {
      decorations = decos;
      decorationsKey = dKey;
      emit('decorations', decorations);
    }
    if (firstState || s.revealed !== revealed) {
      revealed = s.revealed;
      emit('revealed', revealed);
    }
    if (firstState || s.channelLabel !== channelLabel) {
      channelLabel = s.channelLabel;
      emit('channelLabel', channelLabel);
    }
  }

  function attach(r: SdkRoom): void {
    room = r;
    saveToken(r.reconnectionToken, opts);
    r.onStateChange((s) => onState(s));
    r.onMessage('*', (type: string | number, payload: unknown) => {
      if (type === 'position') mover.reset(payload as Pose);
      for (const cb of eventListeners.get(String(type)) ?? [])
        (cb as (p: unknown) => void)(payload);
    });
    r.onDrop(() => {
      if (r === room) setStatus('reconnecting');
    });
    r.onReconnect(() => {
      if (r !== room) return;
      setStatus('connected');
      // SDK는 onReconnect를 부른 뒤에 새 토큰을 넣는다
      setTimeout(() => {
        if (r === room && !leaving) saveToken(r.reconnectionToken, opts);
      }, 0);
    });
    r.onLeave((code) => {
      if (r !== room) return;
      if (leaving || code === CONSENTED) close('left');
      else if (code === ROOM_CLOSE_REPLACED) close('replaced');
      else void recover();
    });
    emit('self', r.sessionId);
  }

  function close(reason: CloseReason): void {
    if (reason !== 'lost') clearToken();
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', touchToken);
    setStatus('closed', reason);
  }

  async function recover(): Promise<void> {
    if (recovering || status === 'closed') return;
    recovering = true;
    setStatus('reconnecting');
    const old = room;
    old.removeAllListeners();
    for (let attempt = 0; attempt < REJOIN_ATTEMPTS && !leaving; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, REJOIN_DELAY_MS));
      try {
        const next = await connect(opts);
        if (leaving) {
          void next.leave(true);
          break;
        }
        for (const id of [...known.keys()]) emit('playerRemove', id);
        known.clear();
        interp.clear();
        cat = null;
        seenState = false;
        recovering = false;
        attach(next);
        setStatus('connected');
        return;
      } catch (e) {
        // 서버가 거절한 이유는 다시 해도 같다
        if (isRoomJoinError(joinFailureOf(e))) break;
      }
    }
    recovering = false;
    close(leaving ? 'left' : 'lost');
  }

  // 폰을 잠갔다 켜면 소켓이 조용히 죽어 있을 수 있어 돌아왔을 때 핑으로 확인한다
  function onVisibility(): void {
    if (document.visibilityState === 'hidden') {
      touchToken();
      return;
    }
    if (status !== 'connected') return;
    const r = room;
    if (!r.connection.isOpen) {
      void recover();
      return;
    }
    let answered = false;
    r.ping(() => {
      answered = true;
    });
    setTimeout(() => {
      // 동의 없는 끊기: 서버는 유예를 주고 SDK는 자동 재접속을 시작한다
      if (!answered && r === room && status === 'connected') void r.leave(false);
    }, PING_TIMEOUT_MS);
  }

  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', touchToken);
  attach(first);

  return {
    kind: opts.kind,
    map: opts.map,
    code: roomCode(opts),
    get sessionId() {
      return room.sessionId;
    },
    get state() {
      // 재접속 중 SDK가 새 스키마를 만든 직후에는 칸이 비어 있다: 읽는 쪽이 매 프레임 쓰므로 빈 상태를 준다
      const s = room.state as Partial<RoomStateView> | undefined;
      return s?.players ? (s as RoomStateView) : EMPTY_STATE;
    },
    get status() {
      return status;
    },
    send(type, payload) {
      room.send(type, payload);
    },
    onEvent(type, cb) {
      const set = eventListeners.get(type) ?? new Set<Listener>();
      eventListeners.set(type, set);
      set.add(cb as Listener);
      return () => set.delete(cb as Listener);
    },
    on(name, cb) {
      const set = stateListeners.get(name) ?? new Set<Listener>();
      stateListeners.set(name, set);
      set.add(cb as Listener);
      const replay = cb as (v: RoomStateEvents[keyof RoomStateEvents]) => void;
      if (name === 'playerAdd') for (const { view } of known.values()) replay(view);
      if (name === 'self') replay(room.sessionId);
      if (seenState) {
        if (name === 'cat' && cat) replay(cat.view);
        if (name === 'decorations') replay(decorations);
        if (name === 'revealed') replay(revealed);
        if (name === 'channelLabel') replay(channelLabel);
      }
      return () => set.delete(cb as Listener);
    },
    onStatus(cb) {
      statusListeners.add(cb);
      return () => statusListeners.delete(cb);
    },
    setLocalPose(pose, nowMs = performance.now()) {
      if (status === 'connected') mover.update(pose, nowMs);
    },
    sample: (id, renderTimeMs) => interp.sample(id, renderTimeMs),
    sampleCat: (renderTimeMs) => interp.sample(CAT_ID, renderTimeMs),
    async leave() {
      if (status === 'closed') return;
      leaving = true;
      clearToken();
      await room.leave(true);
      close('left');
    },
  };
}
