import { Callbacks, Client, type Room } from '@colyseus/sdk';
import {
  homeLayoutSchema,
  normalizeCode,
  RECONNECT_GRACE_SEC,
  ROOM_CLOSE_EVENT_ENDED,
  ROOM_CLOSE_REPLACED,
  ROOM_JOIN_ERRORS,
  SHARED_VERSION,
  unpackSnow,
  VILLAGE_CODE_LENGTH,
  VILLAGE_ROOM,
  type CatMood,
  type CatStateName,
  type ClientMessages,
  type ExclusiveInteractionId,
  type Gender,
  type HouseResident,
  type JoinOptions,
  type MapId,
  type PlacedFurniture,
  type RoomJoinError,
  type RoomKind,
  type ServerMessages,
  type Snowman,
} from '@psv/shared';
import { serverUrl } from './api';
import { villageToken } from './roomToken';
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
  /** 앉거나 누운 자리(SeatSpot.key), 서 있으면 ''. x·z는 앉기 전 자리 그대로 */
  seat: string;
  /** 집 주인으로서의 공개 id(친구 마을에서만, 아니면 ''). 집이 없던 서버의 방에는 없다 */
  homeId?: string;
  /** 서버 시각(ms). 같은 이모티콘을 다시 써도 바뀐다 */
  emoteAt: number;
  // 눈 놀이 값은 방 상태에서 바로 읽는다(playerChange로 오는 복사본에는 없다). 옛 서버의 방에도 없다
  /** 굴리는 중인 눈덩이 반지름(m). 0이면 굴리지 않는다 */
  roll?: number;
  snowed?: number;
  frozen?: boolean;
  snowHits?: number;
  // 간식은 방 상태에서 바로 읽는다(playerChange로 오는 복사본에는 없다). 옛 서버의 방에도 없다
  /** 손에 든 간식(TreatKind). 없으면 '' */
  treat?: string;
  /** 마시멜로는 구워진 정도(0~100), 핫초코는 남은 모금 수 */
  treatLevel?: number;
}

export interface CatView {
  x: number;
  z: number;
  ry: number;
  state: CatStateName;
  targetId: string;
  mood: CatMood;
  /** 자리를 잡은 가구 자리(GuestSpot.key), 아니면 ''. 옛 서버의 방에는 없다 */
  spot?: string;
}

/** SDK가 만든 스키마 맵에서 읽는 것만 */
export interface MapLike<V> {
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
  // 아래는 마이룸이 없던 서버의 방에는 없다
  /** 주인이 방에 있으면 그 공개 id, 아니면 '' */
  homeOwner?: string;
  /** 주인 닉네임. 마이룸이 아니면 '' */
  homeOwnerName?: string;
  /** 가구 배치 JSON(PlacedFurniture[]) */
  homeLayout?: string;
  homeWall?: string;
  homeFloor?: string;
  homeFrame?: string;
  /** 꺼 둔 불·가전 id */
  lightsOff?: Iterable<string>;
  /** 씅질이가 이 방에 있다(마이룸은 초대 전 false) */
  catHere?: boolean;
  /** 박승마을 집에 자리를 잡은 주민(친구 마을에서만 채운다) */
  residents?: MapLike<HouseResident>;
  /** 마이룸이면 그 집의 homeId, 아니면 '' */
  homeId?: string;
  /** 눈 놀이 맵의 눈사람 */
  snowmen?: MapLike<Snowman>;
}

/** on(name, cb)로 받는 방 상태 변화. 위치 변화는 여기로 오지 않는다(sample로 읽는다) */
export interface RoomStateEvents {
  /** 구독하는 순간 이미 있던 주민도 하나씩 온다 */
  playerAdd: PlayerView;
  playerRemove: string;
  /** 위치를 뺀 칸(닉네임·옷·단계·추격·독점·이모티콘)이 바뀜 */
  playerChange: PlayerView;
  /** 씅질이 상태·대상·기분·가구 자리가 바뀜(위치 제외) */
  cat: CatView;
  decorations: readonly string[];
  revealed: boolean;
  channelLabel: string;
  homeOwner: string;
  homeOwnerName: string;
  homeLayout: readonly PlacedFurniture[];
  homeWall: string;
  homeFloor: string;
  homeFrame: string;
  lightsOff: readonly string[];
  catHere: boolean;
  residents: readonly HouseResident[];
  homeId: string;
  snowmen: readonly Snowman[];
  /** 내 homeId. 공개 채널은 '' */
  myHomeId: string;
  /** 내 공개 id. 새로 입장해 방을 갈아타면 바뀐다 */
  self: string;
}

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'closed';
/** left: 내가 나감 / replaced: 다른 기기·탭에서 같은 주민으로 들어와 밀려남 / eventEnded: 이벤트 맵이 닫힘 / lost: 다시 붙지 못함 */
export type CloseReason = 'left' | 'replaced' | 'eventEnded' | 'lost';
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
  /** 들어간 집(homeId). null = 내 집이거나 마이룸이 아님 */
  readonly home: string | null;
  /** 내 공개 id(= 방 상태 players의 키) */
  readonly sessionId: string;
  readonly state: RoomStateView;
  /** 화면이 따를 내 자리(SeatSpot.key, 서 있으면 ''). 일어나거나 걸은 뒤에는 늦게 온 서버 상태와 상관없이 '' */
  readonly mySeat: string;
  /** 앉겠다고 하고 답을 기다린다. 이때 자리가 바뀌면 걸은 것으로 보고 앉기를 그만둔다 */
  readonly sittingDown: boolean;
  readonly status: ConnectionStatus;
  /** 앉기(seat)는 앞서 보낸 앉기의 답을 기다리는 동안 보내지 않는다(연타로 두 자리를 오가지 않게) */
  send<K extends keyof ClientMessages>(type: K, payload: ClientMessages[K]): void;
  /** 서버→클라 메시지. messages.ts의 ServerMessages에 이름이 더해지면 그대로 쓸 수 있다 */
  onEvent<K extends keyof ServerMessages>(
    type: K,
    cb: (payload: ServerMessages[K]) => void,
  ): () => void;
  on<K extends keyof RoomStateEvents>(name: K, cb: (value: RoomStateEvents[K]) => void): () => void;
  onStatus(cb: (status: ConnectionStatus, reason?: CloseReason) => void): () => void;
  /** 매 프레임 내 위치를 넘긴다. 80ms 간격·바뀐 값만 move로 나간다. urgent면 간격을 기다리지 않는다 */
  setLocalPose(pose: Pose, nowMs?: number, urgent?: boolean): void;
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
/** SDK 자동 재접속은 짧은 끊김만 맡긴다(약 6초). 그 뒤는 recover가 서버 유예 시간에 맞춰 이어 간다 */
const SDK_RETRIES = 5;
/** 끊긴 뒤 이 시간 안에는 토큰으로 같은 자리에 돌아가 본다(서버가 자리를 지켜 주는 시간) */
const SEAT_GRACE_MS = RECONNECT_GRACE_SEC * 1000;
/** 끊긴 뒤 이 시간이 지나도록 못 붙으면 로비로 보낸다(유예 뒤 새 입장을 몇 번 더 해 볼 여유) */
const RECOVER_GIVE_UP_MS = SEAT_GRACE_MS + 15_000;
const MAX_RETRY_DELAY_MS = 5000;
const RETRY_DELAYS_MS = [500, 1000, 2000, 3000, 4000, MAX_RETRY_DELAY_MS];
/** 프록시가 서버를 못 찾을 때의 응답. 방이 사라졌다는 답이 아니다 */
const GATEWAY_ERRORS: readonly number[] = [502, 503, 504];
const CONSENTED = 4000;
/** 앉기·일어나기 요청의 답(내 seat)을 기다리는 시간 */
const SEAT_ANSWER_MS = 1500;
const CAT_ID = '\u0000cat';

type SdkRoom = Awaited<ReturnType<typeof rawJoin>>;

let client: Client | null = null;
let protocolChecked = false;

export function getClient(): Client {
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
  villageToken.write({
    token,
    kind: opts.kind,
    map: opts.map,
    code: roomCode(opts),
    home: opts.home ?? null,
    playerId: opts.playerId,
    savedAt: Date.now(),
  });
}

export function joinFailureOf(e: unknown): JoinFailure {
  if (e instanceof JoinError) return e.reason;
  if (e instanceof Error) {
    if (isRoomJoinError(e.message)) return e.message;
    if (typeof (e as { code?: unknown }).code === 'number') return 'SERVER';
  }
  return 'NETWORK';
}

/** 서버가 답했는데 그 자리가 없다(재시작으로 방이 사라짐·유예 만료). 닿지 않은 것과 달리 기다려도 소용없다 */
function seatGone(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'number' && !GATEWAY_ERRORS.includes(code);
}

/** ms 뒤에 돌아온다. 탭이 가려져 있으면 보일 때까지 더 기다리고, 가려져 있던 시간을 돌려준다 */
async function pause(ms: number): Promise<number> {
  await new Promise((resolve) => setTimeout(resolve, ms));
  if (document.visibilityState !== 'hidden') return 0;
  const hiddenAt = Date.now();
  await new Promise<void>((resolve) => {
    const onShow = () => {
      if (document.visibilityState === 'hidden') return;
      document.removeEventListener('visibilitychange', onShow);
      resolve();
    };
    document.addEventListener('visibilitychange', onShow);
  });
  return Date.now() - hiddenAt;
}

export async function checkProtocol(): Promise<void> {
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

let seatQueue: Promise<unknown> = Promise.resolve();

/**
 * 자리를 잡는 시도(입장·재접속)는 마을·게임을 통틀어 한 번에 하나만 한다. 서버는 같은 주민의 자리를
 * 나중에 붙은 것만 남기므로, 버린 시도가 늦게 붙으면 새로 잡은 자리가 끊긴다
 */
function inTurn<T>(task: () => Promise<T>): Promise<T> {
  const run = seatQueue.then(task);
  seatQueue = run.catch(() => undefined);
  return run;
}

/** 남긴 토큰이 있으면 그 자리로 재접속하고, 안 되면 새로 입장한다. 실패는 JoinError로 던진다 */
export function takeSeat<R>(
  saved: string | null,
  forget: () => void,
  reconnect: (token: string) => Promise<R>,
  join: () => Promise<R>,
): Promise<R> {
  return inTurn(async () => {
    if (saved) {
      try {
        return await reconnect(saved);
      } catch {
        forget();
      }
    }
    try {
      return await join();
    } catch (e) {
      throw new JoinError(joinFailureOf(e));
    }
  });
}

/** 같은 방 조건으로 남긴 토큰이 있으면 그 자리부터 */
function connect(opts: JoinOptions): Promise<SdkRoom> {
  const saved = villageToken.read();
  const mine =
    saved &&
    // 이전 코드로 사람이 바뀌었으면 옛 사람의 자리로 돌아가지 않는다
    saved.playerId === opts.playerId &&
    saved.kind === opts.kind &&
    saved.map === opts.map &&
    saved.code === roomCode(opts) &&
    (saved.home ?? null) === (opts.home ?? null);
  return takeSeat(
    mine ? saved.token : null,
    villageToken.clear,
    (token) => getClient().reconnect<RoomStateView>(token),
    () => rawJoin(getClient(), opts),
  );
}

/** 자리를 지키는 데 SDK 방에서 쓰는 것만 */
type SeatRoom = Pick<
  Room,
  | 'reconnectionToken'
  | 'reconnection'
  | 'connection'
  | 'onDrop'
  | 'onReconnect'
  | 'onLeave'
  | 'removeAllListeners'
  | 'ping'
  | 'leave'
>;

export interface SeatKeeper {
  readonly status: ConnectionStatus;
  onStatus(cb: (status: ConnectionStatus, reason?: CloseReason) => void): () => void;
  leave(): Promise<void>;
}

/**
 * 들어간 자리 지키기(마을과 게임 방이 함께 쓴다): 토큰 저장, 끊김 알림, 다시 붙기, 화면으로 돌아왔을 때 확인.
 * listen은 처음과 방을 갈아탈 때마다 불려 그 방의 상태·메시지를 구독하고, forget은 갈아타기 직전에 옛 방의 값을 비운다.
 */
export function keepSeat<R extends SeatRoom>(
  first: R,
  seat: {
    token: { clear(): void; touch(): void };
    save(token: string): void;
    reconnect(token: string): Promise<R>;
    /** 자리를 잃었을 때 같은 곳에 새로 들어간다 */
    rejoin(): Promise<R>;
    listen(room: R): void;
    forget(): void;
  },
): SeatKeeper {
  let room = first;
  let status: ConnectionStatus = 'connected';
  let leaving = false;
  let recovering = false;
  /** 이번 끊김이 시작된 시각(SDK 자동 재접속 시간도 유예에 넣는다) */
  let droppedAt: number | null = null;
  const statusListeners = new Set<(s: ConnectionStatus, r?: CloseReason) => void>();

  function setStatus(next: ConnectionStatus, reason?: CloseReason): void {
    if (status === 'closed' || status === next) return;
    status = next;
    for (const cb of statusListeners) cb(next, reason);
  }

  function attach(r: R): void {
    room = r;
    r.reconnection.maxRetries = SDK_RETRIES;
    seat.save(r.reconnectionToken);
    seat.listen(r);
    r.onDrop(() => {
      if (r !== room) return;
      droppedAt ??= Date.now();
      setStatus('reconnecting');
    });
    r.onReconnect(() => {
      if (r !== room) return;
      droppedAt = null;
      setStatus('connected');
      // SDK는 onReconnect를 부른 뒤에 새 토큰을 넣는다
      setTimeout(() => {
        if (r === room && !leaving) seat.save(r.reconnectionToken);
      }, 0);
    });
    r.onLeave((code) => {
      if (r !== room) return;
      if (leaving || code === CONSENTED) close('left');
      else if (code === ROOM_CLOSE_REPLACED) close('replaced');
      else if (code === ROOM_CLOSE_EVENT_ENDED) close('eventEnded');
      else void recover();
    });
  }

  function close(reason: CloseReason): void {
    if (reason !== 'lost') seat.token.clear();
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', seat.token.touch);
    setStatus('closed', reason);
  }

  /**
   * SDK가 포기했거나 다른 이유로 닫혔을 때. 끊긴 뒤 서버 유예(20초) 동안은 간격을 늘려 가며 토큰으로 같은 자리에 돌아가 보고,
   * 서버가 그 자리를 모른다고 답하거나 유예가 지나면 같은 옵션으로 새로 입장한다. 끊긴 지 RECOVER_GIVE_UP_MS가 지나면 lost.
   * 탭이 가려져 있던 시간은 셈에 넣지 않는다(돌아와서 이어 간다).
   */
  async function recover(): Promise<void> {
    if (recovering || status === 'closed') return;
    recovering = true;
    setStatus('reconnecting');
    const old = room;
    old.removeAllListeners();
    let token: string | null = old.reconnectionToken;
    let since = droppedAt ?? Date.now();

    const reconnectOrJoin = async (): Promise<R> => {
      if (token && Date.now() - since < SEAT_GRACE_MS) {
        try {
          return await seat.reconnect(token);
        } catch (e) {
          // 그새 나갔으면 새로 입장하지 않는다
          if (!seatGone(e) || leaving) throw e;
          token = null;
        }
      }
      return seat.rejoin();
    };

    let ended = false;
    for (let attempt = 0; !leaving; attempt++) {
      if (attempt > 0) {
        const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length) - 1];
        since += await pause(delay ?? MAX_RETRY_DELAY_MS);
      }
      if (leaving || Date.now() - since > RECOVER_GIVE_UP_MS) break;
      try {
        // 차례를 기다리는 사이에 나갔으면 시도하지 않는다
        const next = await inTurn(async () => (leaving ? null : reconnectOrJoin()));
        if (!next || leaving) {
          void next?.leave(true);
          break;
        }
        seat.forget();
        recovering = false;
        droppedAt = null;
        attach(next);
        setStatus('connected');
        return;
      } catch (e) {
        // 서버가 거절한 이유는 다시 해도 같다
        const failure = joinFailureOf(e);
        ended = failure === 'EVENT_ENDED';
        if (isRoomJoinError(failure)) break;
      }
    }
    recovering = false;
    droppedAt = null;
    close(leaving ? 'left' : ended ? 'eventEnded' : 'lost');
  }

  // 폰을 잠갔다 켜면 소켓이 조용히 죽어 있을 수 있어 돌아왔을 때 핑으로 확인한다
  function onVisibility(): void {
    if (document.visibilityState === 'hidden') {
      seat.token.touch();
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
  window.addEventListener('pagehide', seat.token.touch);
  attach(first);

  return {
    get status() {
      return status;
    },
    onStatus(cb) {
      statusListeners.add(cb);
      return () => statusListeners.delete(cb);
    },
    async leave() {
      if (status === 'closed') return;
      leaving = true;
      seat.token.clear();
      // 되살리는 중의 옛 방은 이미 닫혀 leave의 답이 오지 않는다
      if (!recovering) await room.leave(true);
      close('left');
    },
  };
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
    seat: p.seat ?? '',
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
    p.seat,
  ].join('\u0000');

const catView = (c: CatView): CatView => ({
  x: c.x,
  z: c.z,
  ry: c.ry,
  state: c.state,
  targetId: c.targetId,
  mood: c.mood,
  spot: c.spot ?? '',
});
const catKey = (c: CatView) => `${c.state}\u0000${c.targetId}\u0000${c.mood}\u0000${c.spot ?? ''}`;

const snowmanView = (s: Snowman): Snowman => ({
  id: s.id,
  x: s.x,
  z: s.z,
  ry: s.ry,
  balls: Array.from(s.balls),
  face: s.face,
  hat: s.hat,
  scarf: s.scarf,
  arms: s.arms,
  builders: Array.from(s.builders),
  owners: Array.from(s.owners),
});

/** SDK 상태 콜백에서 쓰는 것만. 서버의 스키마 클래스는 클라이언트에 없다 */
interface SnowmanCallbacks {
  onAdd(name: 'snowmen', cb: (s: Snowman) => void): void;
  onRemove(name: 'snowmen', cb: () => void): void;
  onChange(s: Snowman, cb: () => void): void;
  onAdd(s: Snowman, list: SnowmanList, cb: () => void): void;
  onRemove(s: Snowman, list: SnowmanList, cb: () => void): void;
  onChange(s: Snowman, list: SnowmanList, cb: () => void): void;
}
type SnowmanList = 'balls' | 'builders' | 'owners';

/** 눈사람이 하나라도 바뀌면 부른다(그 패치의 onStateChange보다 먼저). 같은 방에 다시 붙어도 이어진다 */
function watchSnowmen(room: SdkRoom, changed: () => void): void {
  const state = Callbacks.get(room as never) as unknown as SnowmanCallbacks;
  state.onAdd('snowmen', (s) => {
    changed();
    state.onChange(s, changed);
    for (const list of ['balls', 'builders', 'owners'] as const) {
      state.onAdd(s, list, changed);
      state.onRemove(s, list, changed);
      state.onChange(s, list, changed);
    }
  });
  state.onRemove('snowmen', changed);
}

function parseLayout(json: string): readonly PlacedFurniture[] {
  try {
    return homeLayoutSchema.safeParse(JSON.parse(json)).data ?? [];
  } catch {
    return [];
  }
}

/** 값이 하나인 방 상태 칸: 바뀔 때만 알리고 늦게 구독해도 지금 값을 준다 */
type ScalarName =
  | 'revealed'
  | 'channelLabel'
  | 'homeOwner'
  | 'homeOwnerName'
  | 'homeWall'
  | 'homeFloor'
  | 'homeFrame'
  | 'catHere'
  | 'homeId'
  | 'myHomeId';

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
  let seenState = false;

  const known = new Map<string, { view: PlayerView; key: string }>();
  let cat: { view: CatView; key: string } | null = null;
  let decorations: readonly string[] = [];
  let decorationsKey = '';
  const scalars = new Map<string, unknown>();
  let layoutJson = '';
  let layout: readonly PlacedFurniture[] = [];
  let lightsOff: readonly string[] = [];
  let residents: readonly HouseResident[] = [];
  let residentsKey = '';
  let snowmen: readonly Snowman[] = [];
  let snowmenChanged = false;
  // 내가 마지막으로 바란 자리('' = 서 있기). 이와 다른 서버 상태는 앞선 요청의 늦은 답이다. null = 이 방에서 아직 앉거나 일어난 적 없음
  let wanted: { seat: string; at: number } | null = null;
  let lastPose: Pose | null = null;

  const stateListeners = new Map<keyof RoomStateEvents, Set<Listener>>();
  const eventListeners = new Map<string, Set<Listener>>();
  const interp = createInterpolator();
  const mover = createMoveThrottle((pose) => room.send('move', pose));

  function emit<K extends keyof RoomStateEvents>(name: K, value: RoomStateEvents[K]): void {
    for (const cb of stateListeners.get(name) ?? []) (cb as (v: RoomStateEvents[K]) => void)(value);
  }

  function syncScalar<K extends ScalarName>(
    name: K,
    value: RoomStateEvents[K],
    first: boolean,
  ): void {
    if (!first && scalars.get(name) === value) return;
    scalars.set(name, value);
    emit(name, value);
  }

  const serverSeat = () =>
    (room.state as Partial<RoomStateView> | undefined)?.players?.get(room.sessionId)?.seat ?? '';

  const awaitingSeat = (nowMs: number) =>
    wanted !== null && wanted.seat !== '' && nowMs - wanted.at < SEAT_ANSWER_MS;

  function sendStand(nowMs: number): void {
    wanted = { seat: '', at: nowMs };
    room.send('seat', { seat: null });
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
        // 답이 왔으니 더 기다리지 않는다
        if (id === room.sessionId && view.seat !== prev.view.seat && view.seat === wanted?.seat)
          wanted.at = -Infinity;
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
      // 배웅했다가 다시 부르면 옛 자리에서 이어지지 않게 새 자리부터 센다
      if (s.catHere && scalars.get('catHere') === false) interp.remove(CAT_ID);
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
    syncScalar('revealed', s.revealed, firstState);
    syncScalar('channelLabel', s.channelLabel, firstState);
    syncScalar('homeOwner', s.homeOwner ?? '', firstState);
    syncScalar('homeOwnerName', s.homeOwnerName ?? '', firstState);
    syncScalar('homeWall', s.homeWall ?? '', firstState);
    syncScalar('homeFloor', s.homeFloor ?? '', firstState);
    syncScalar('homeFrame', s.homeFrame ?? '', firstState);
    syncScalar('catHere', s.catHere ?? true, firstState);
    syncScalar('homeId', s.homeId ?? '', firstState);
    syncScalar('myHomeId', s.players.get(room.sessionId)?.homeId ?? '', firstState);
    const plates: HouseResident[] = [];
    s.residents?.forEach(({ homeId, house, nickname, visitors }) =>
      plates.push({ homeId, house, nickname, visitors }),
    );
    const rKey = JSON.stringify(plates);
    if (firstState || rKey !== residentsKey) {
      residents = plates;
      residentsKey = rKey;
      emit('residents', residents);
    }
    if (firstState || snowmenChanged) {
      snowmenChanged = false;
      const men: Snowman[] = [];
      s.snowmen?.forEach((m) => men.push(snowmanView(m)));
      snowmen = men;
      emit('snowmen', snowmen);
    }
    const off = Array.from(s.lightsOff ?? []);
    if (firstState || off.join() !== lightsOff.join()) {
      lightsOff = off;
      emit('lightsOff', lightsOff);
    }
    const json = s.homeLayout ?? '[]';
    if (firstState || json !== layoutJson) {
      layoutJson = json;
      layout = parseLayout(json);
      emit('homeLayout', layout);
    }
  }

  function listen(r: SdkRoom): void {
    room = r;
    lastPose = null;
    watchSnowmen(r, () => {
      snowmenChanged = true;
    });
    r.onStateChange((s) => onState(s));
    r.onMessage('*', (rawType: string | number, raw: unknown) => {
      const snow = unpackSnow(rawType, raw);
      const type = snow?.type ?? rawType;
      const payload = snow?.message ?? raw;
      if (type === 'position') {
        mover.reset(payload as Pose);
        // 서버가 옮긴 것을 내가 걸은 것으로 보면 기다리던 앉기가 취소된다
        lastPose = payload as Pose;
      }
      for (const cb of eventListeners.get(String(type)) ?? [])
        (cb as (p: unknown) => void)(payload);
    });
    emit('self', r.sessionId);
  }

  const keeper = keepSeat(first, {
    token: villageToken,
    save: (token) => saveToken(token, opts),
    reconnect: (token) => getClient().reconnect<RoomStateView>(token),
    // 다시 붙는 것이지 포털이나 게임에서 넘어온 것이 아니다
    rejoin: () => rawJoin(getClient(), { ...opts, fromMap: undefined, fromClone: undefined }),
    listen,
    forget() {
      for (const id of [...known.keys()]) emit('playerRemove', id);
      known.clear();
      interp.clear();
      cat = null;
      seenState = false;
    },
  });

  return {
    kind: opts.kind,
    map: opts.map,
    code: roomCode(opts),
    home: opts.home ?? null,
    get sessionId() {
      return room.sessionId;
    },
    get state() {
      // 재접속 중 SDK가 새 스키마를 만든 직후에는 칸이 비어 있다: 읽는 쪽이 매 프레임 쓰므로 빈 상태를 준다
      const s = room.state as Partial<RoomStateView> | undefined;
      return s?.players ? (s as RoomStateView) : EMPTY_STATE;
    },
    get mySeat() {
      const seat = serverSeat();
      return wanted === null || wanted.seat === seat ? seat : '';
    },
    get sittingDown() {
      return awaitingSeat(performance.now());
    },
    get status() {
      return keeper.status;
    },
    send(type, payload) {
      if (type === 'seat') {
        const { seat } = payload as ClientMessages['seat'];
        const at = performance.now();
        if (seat === null) {
          sendStand(at);
          return;
        }
        if (awaitingSeat(at)) return;
        // 달리다 앉으면 서버가 아는 자리는 아직 손이 닿지 않는 곳일 수 있다
        if (lastPose && keeper.status === 'connected') mover.update(lastPose, at, true);
        wanted = { seat, at };
      }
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
        if (name === 'homeLayout') replay(layout);
        if (name === 'lightsOff') replay(lightsOff);
        if (name === 'residents') replay(residents);
        if (name === 'snowmen') replay(snowmen);
        if (scalars.has(name)) replay(scalars.get(name) as RoomStateEvents[ScalarName]);
      }
      return () => set.delete(cb as Listener);
    },
    onStatus: keeper.onStatus,
    setLocalPose(pose, nowMs = performance.now(), urgent = false) {
      const walked = lastPose !== null && (lastPose.x !== pose.x || lastPose.z !== pose.z);
      lastPose = { ...pose };
      if (walked && wanted?.seat) wanted = { seat: '', at: nowMs };
      // 앉겠다고 한 뒤에 제자리에서 돌던 방향이 move로 나가면 서버가 바로 일으킨다
      if (awaitingSeat(nowMs) || keeper.status !== 'connected') return;
      const seat = serverSeat();
      // 일어나기가 버려졌다(전송 제한·끊김). 나는 서 있으니 서버를 맞춘다
      if (wanted && seat && seat !== wanted.seat && nowMs - wanted.at >= SEAT_ANSWER_MS)
        sendStand(nowMs);
      mover.update(pose, nowMs, urgent);
    },
    sample: (id, renderTimeMs) => interp.sample(id, renderTimeMs),
    sampleCat: (renderTimeMs) => interp.sample(CAT_ID, renderTimeMs),
    leave: keeper.leave,
  };
}
