import {
  defineRoom,
  Room,
  ServerError,
  type AuthContext,
  type Client,
  type Deferred,
} from '@colyseus/core';
import {
  AFFINITY_LEVELS,
  CHANNEL_CAPACITY,
  CHAT_INTERVAL_MS,
  CHASE_SPEED_FACTOR,
  clientMessageSchemas,
  exposedParts,
  FRIEND_CAPACITY,
  isNicknameAllowed,
  isWalkable,
  joinOptionsSchema,
  MAPS,
  normalizeCode,
  outfitFitsGender,
  PLAYER_WALK_SPEED,
  RECONNECT_GRACE_SEC,
  ROOM_CLOSE_REPLACED,
  ROOM_JOIN_ERRORS,
  VILLAGE_CODE_LENGTH,
  type BodyPart,
  type Gender,
  type MapDef,
  type MapId,
  type Outfit,
  type RoomJoinError,
  type RoomKind,
  type ServerMessages,
  type Vec2,
  type VillagePlay,
  VILLAGE_DECORATIONS,
} from '@psv/shared';
import { createRng, type CatPlayerView } from '@psv/game-core';
import type { z } from 'zod';
import type { Db } from '../db/database';
import { addVillageMember, getVillage } from '../db/villages';
import {
  clientAddress,
  CODE_GUESS_RULES,
  KeyedLimiter,
  PEER_ADDRESS_HEADER,
  TokenBucket,
  type RateRule,
} from '../rateLimit';
import { CAT_TICK_MS, CatController } from './catController';
import { PlayerState, RoomState } from './state';

// 클라이언트는 원격 주민을 100ms 버퍼로 보간한다. 15Hz면 버퍼 안에 패치가 늘 들어온다.
export const PATCH_RATE_MS = 66;
// 이 이상 보내면 Colyseus가 연결을 끊는다(메시지별 제한보다 한참 위).
const MAX_MESSAGES_PER_SEC = 60;

// 이동 검증: 걷는 속도에 지연·떨림 여유를 곱해 거리 예산을 채우고, 이동한 만큼 쓴다.
const MOVE_SPEED_SLACK = 1.25;
const MOVE_BUDGET_SEC = 1;
const PATH_SAMPLE_STEP = 0.25;
const SPAWN_SCATTER = 2;
const SPAWN_TRIES = 20;

type MessageType = keyof typeof clientMessageSchemas;
type Received<K extends MessageType> = z.output<(typeof clientMessageSchemas)[K]>;

const RATES: Record<MessageType, RateRule> = {
  move: { burst: 5, perSec: 20 },
  emote: { burst: 3, perSec: 1 },
  phrase: { burst: 3, perSec: 1 },
  chat: { burst: 1, perSec: 1000 / CHAT_INTERVAL_MS },
  profile: { burst: 3, perSec: 0.5 },
  holding: { burst: 5, perSec: 2 },
  interact: { burst: 3, perSec: 2 },
  patResult: { burst: 2, perSec: 1 },
  requestExclusive: { burst: 2, perSec: 0.5 },
  endExclusive: { burst: 2, perSec: 1 },
  ignoreDemand: { burst: 2, perSec: 1 },
};

const MAP_LABELS: Record<MapId, string> = { parkseung: '박승마을', dong101: '101동' };

/** onAuth에서 검증을 마친 입장 정보. client.auth로 onJoin에 넘어간다(상태에 싣지 않는다). */
export interface JoinAuth {
  playerId: string;
  nickname: string;
  gender: Gender;
  outfit: Outfit;
  level: number;
  kind: RoomKind;
  map: MapId;
  code: string | null;
  holdingBugeo: boolean;
}

/** 서버 메모리에만 두는 주민 정보. 키는 공개 id(세션 id). */
export interface Member {
  playerId: string;
  exposed: BodyPart[];
  /** 지금 연결돼 있는지(재접속 유예 중이면 false: 씅질이는 없는 사람으로 본다) */
  connected: boolean;
  holdingBugeo: boolean;
  moveBudget: number;
  budgetAt: number;
  limits: Record<MessageType, TokenBucket>;
}

type VillageClient = Client<{ auth: JoinAuth }>;

function joinError(kind: RoomJoinError): ServerError {
  const e = ROOM_JOIN_ERRORS[kind];
  return new ServerError(e.code, e.message);
}

/** 방 입장과 REST가 함께 쓰는 마을 코드 대입 막기 */
export interface CodeGuard {
  codeGuesses: KeyedLimiter;
  trustProxy: boolean;
}

function authorize(
  db: Db,
  options: unknown,
  guard: CodeGuard,
  address: string | undefined,
): JoinAuth {
  const parsed = joinOptionsSchema.safeParse(options);
  if (!parsed.success) throw joinError('BAD_OPTIONS');
  const o = parsed.data;
  const nickname = o.nickname.trim();
  if (!isNicknameAllowed(nickname) || !outfitFitsGender(o.outfit, o.gender)) {
    throw joinError('BAD_OPTIONS');
  }
  const { revealSeen, ...rest } = o;
  let code: string | null = null;
  if (o.kind === 'friend') {
    // 주소를 모르면(index.ts를 거치지 않은 연결) playerId로라도 센다
    const key = address ?? `player:${o.playerId}`;
    const now = Date.now();
    if (guard.codeGuesses.blocked(key, now)) throw joinError('RATE_LIMITED');
    code = normalizeCode(o.code ?? '', VILLAGE_CODE_LENGTH);
    const village = code === null ? null : getVillage(db, code);
    // 없는 코드로 새 마을을 몰래 만들지 않는다. 형식이 틀린 코드도 같은 "없는 마을"이다.
    if (code === null || !village) {
      guard.codeGuesses.take(key, now);
      throw joinError('NO_VILLAGE');
    }
    if (o.map === 'dong101' && village.revealedAt === null) throw joinError('NOT_REVEALED');
    // 꽉 찬 방을 건너뛰고 같은 코드로 새 방을 만들면 마을이 둘로 갈라진다(씅질이 두 마리, 반전도 따로).
    if (openVillageRoom(code, o.map)?.hasReachedMaxClients()) throw joinError('VILLAGE_FULL');
  } else if (o.map === 'dong101' && !anyRevealed(db, revealSeen ?? [])) {
    // 기기 진행만 믿지 않고, 본 적 있다는 마을 중 하나라도 실제로 반전됐는지 DB로 확인한다
    throw joinError('NOT_REVEALED');
  }
  return { ...rest, nickname, code, holdingBugeo: o.holdingBugeo ?? false };
}

function anyRevealed(db: Db, codes: readonly string[]): boolean {
  return codes.some((raw) => {
    const code = normalizeCode(raw, VILLAGE_CODE_LENGTH);
    return code !== null && (getVillage(db, code)?.revealedAt ?? null) !== null;
  });
}

// 친구 마을 코드 → 열려 있는 방들(박승마을·101동). 점수 알림과 정원 검사에 쓴다.
const villageRooms = new Map<string, Set<VillageRoom>>();

function openVillageRoom(code: string, map: MapId): VillageRoom | undefined {
  for (const room of villageRooms.get(code) ?? []) if (room.mapId === map) return room;
  return undefined;
}

/** 마을 발전도가 한 판 늘면(routes의 onVillagePlay) 그 마을의 열린 방 모두에 반영한다. */
export function notifyVillagePlay(code: string, play: VillagePlay): void {
  for (const room of villageRooms.get(code) ?? []) room.applyVillagePlay(play);
}

const roomOptionsSchema = joinOptionsSchema.pick({ kind: true, map: true, code: true });

// 같은 프로세스 안에서 playerId가 지금 머무는 방. 다른 연결로 다시 들어오면 이전 자리를 정리한다.
const activeRooms = new Map<string, VillageRoom>();
// 공개 채널 번호(맵마다 1부터, 빈 번호를 다시 쓴다)
const usedChannels = new Map<MapId, Set<number>>();

function takeChannelNumber(map: MapId): number {
  const used = usedChannels.get(map) ?? new Set<number>();
  usedChannels.set(map, used);
  let n = 1;
  while (used.has(n)) n++;
  used.add(n);
  return n;
}

function pathIsWalkable(map: MapDef, from: Vec2, to: Vec2): boolean {
  const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / PATH_SAMPLE_STEP));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    if (!isWalkable(map, { x: from.x + (to.x - from.x) * t, z: from.z + (to.z - from.z) * t })) {
      return false;
    }
  }
  return true;
}

function createLimits(nowMs: number): Record<MessageType, TokenBucket> {
  const entries = Object.entries(RATES).map(([type, rule]) => [type, new TokenBucket(rule, nowMs)]);
  return Object.fromEntries(entries) as Record<MessageType, TokenBucket>;
}

/** 공개 채널·친구 마을 공용 방. DB가 필요하므로 `defineVillageRoom(db, guard)`로 등록한다. */
export abstract class VillageRoom extends Room<{ state: RoomState; client: VillageClient }> {
  protected abstract readonly db: Db;

  override state = new RoomState();
  /** 서버 메모리의 주민 정보(원본 playerId, 노출 부위 등). 키는 공개 id. */
  readonly members = new Map<string, Member>();
  /** 연결이 끊긴 뒤 같은 자리로 돌아올 수 있는 시간(초). */
  reconnectGraceSec = RECONNECT_GRACE_SEC;
  /** 서버 시각. 테스트가 가짜 시계로 바꿔 150초·60초·날짜 변경을 돌린다 */
  now: () => number = () => Date.now();
  /** false면 타이머가 돌아도 씅질이 틱을 건너뛴다(테스트가 tickCat()으로 직접 돌림) */
  autoTick = true;
  /** 방 하나의 씅질이(onCreate에서 만든다) */
  cat!: CatController;

  kind: RoomKind = 'public';
  mapId: MapId = 'parkseung';
  code: string | null = null;
  #channel = 0;
  readonly #reconnections = new Map<string, Deferred<Client>>();
  #catTimer: NodeJS.Timeout | undefined;

  override onCreate(options: unknown) {
    const o = roomOptionsSchema.parse(options);
    this.kind = o.kind;
    this.mapId = o.map;
    this.code = o.kind === 'friend' ? (o.code ?? null) : null;
    this.maxClients = o.kind === 'public' ? CHANNEL_CAPACITY : FRIEND_CAPACITY;
    this.maxMessagesPerSecond = MAX_MESSAGES_PER_SEC;
    this.setPatchRate(PATCH_RATE_MS);
    // 방마다 다른 씨앗: 같은 날이라도 방마다 씅질이의 자잘한 움직임은 다르다
    this.cat = new CatController(this.catPort(), MAPS[o.map], createRng(this.roomId), this.now());

    const mapLabel = MAP_LABELS[o.map];
    if (this.code === null) {
      this.#channel = takeChannelNumber(o.map);
      this.state.channelLabel = `${mapLabel} ${this.#channel}채널`;
    } else {
      // 동시에 들어온 두 요청이 정원 검사를 함께 통과해도 같은 마을·맵의 두 번째 방은 만들지 않는다
      if (openVillageRoom(this.code, o.map)) throw joinError('VILLAGE_FULL');
      const rooms = villageRooms.get(this.code) ?? new Set<VillageRoom>();
      rooms.add(this);
      villageRooms.set(this.code, rooms);
      this.state.channelLabel = `${mapLabel} · ${this.code}`;
      this.state.code = this.code;
      this.restoreVillage(this.code);
    }

    // 모르는 메시지 종류는 연결을 끊지 않고 조용히 버린다.
    this.onMessage('*', () => undefined);
    this.handle('move', (client, member, player, msg, now) =>
      this.move(client, member, player, msg, now),
    );
    this.handle('emote', (_client, _member, player, msg, now) => {
      player.emote = msg.id;
      player.emoteAt = now;
    });
    this.handle('phrase', (client, _member, _player, msg) => {
      this.broadcast('phrase', {
        from: client.sessionId,
        id: msg.id,
      } satisfies ServerMessages['phrase']);
    });
    this.handle('chat', (client, _member, _player, msg) => {
      this.broadcast('chat', {
        from: client.sessionId,
        text: msg.text,
      } satisfies ServerMessages['chat']);
    });
    this.handle('profile', (_client, member, player, msg) => {
      const gender = msg.gender ?? (player.gender as Gender);
      if (!outfitFitsGender(msg.outfit, gender)) return;
      player.gender = gender;
      player.outfitTop = msg.outfit.top;
      player.outfitBottom = msg.outfit.bottom;
      player.outfitHat = msg.outfit.hat ?? '';
      player.level = msg.level;
      member.exposed = exposedParts(msg.outfit);
    });
    this.handle('holding', (_client, member, _player, msg) => {
      member.holdingBugeo = msg.bugeo;
    });
    this.handle('interact', (client, _member, _player, msg, now) => {
      this.cat.interact(client.sessionId, msg.interaction, now);
    });
    this.handle('requestExclusive', (client, _member, _player, msg, now) => {
      this.cat.interact(client.sessionId, msg.kind, now);
    });
    this.handle('patResult', (client, _member, _player, msg, now) => {
      this.cat.patResult(client.sessionId, msg.taps, msg.windowMs, now);
    });
    this.handle('endExclusive', (client, _member, _player, _msg, now) => {
      this.cat.endExclusive(client.sessionId, now);
    });
    this.handle('ignoreDemand', (client, _member, _player, _msg, now) => {
      this.cat.ignoreDemand(client.sessionId, now);
    });
  }

  /** 씅질이 한 틱(10Hz). 연결된 주민만 씅질이에게 보인다 */
  tickCat(): void {
    const views: CatPlayerView[] = [];
    for (const [id, member] of this.members) {
      const p = this.state.players.get(id);
      if (!p || !member.connected) continue;
      views.push({
        id,
        pos: { x: p.x, z: p.z },
        level: p.level,
        exposed: member.exposed,
        holdingBugeo: member.holdingBugeo,
      });
    }
    this.cat.tick(this.now(), views);
  }

  /** 재접속을 기다리는 자리 수 */
  get reconnecting(): number {
    return this.#reconnections.size;
  }

  get catTicking(): boolean {
    return this.#catTimer !== undefined;
  }

  // 빈 방(재접속 유예 중인 사람만 남은 경우 포함)에서는 씅질이를 멈춰 CPU를 아낀다.
  private updateCatTicking(): void {
    const anyone = [...this.members.values()].some((m) => m.connected);
    if (anyone && this.#catTimer === undefined) {
      this.cat.resume(this.now());
      this.#catTimer = setInterval(() => {
        if (this.autoTick) this.tickCat();
      }, CAT_TICK_MS);
    } else if (!anyone && this.#catTimer !== undefined) {
      clearInterval(this.#catTimer);
      this.#catTimer = undefined;
    }
  }

  private catPort() {
    return {
      state: this.state,
      playerIdOf: (publicId: string) => this.members.get(publicId)?.playerId,
      send: <K extends keyof ServerMessages>(
        publicId: string,
        type: K,
        message: ServerMessages[K],
      ) => {
        this.clients.get(publicId)?.send(type, message);
      },
      broadcast: <K extends keyof ServerMessages>(type: K, message: ServerMessages[K]) => {
        this.broadcast(type, message);
      },
    };
  }

  override onJoin(client: VillageClient) {
    const auth = client.auth;
    // joinById로 다른 방에 끼어드는 것을 막는다: 검증한 옵션이 이 방과 같아야 한다.
    if (!auth || auth.kind !== this.kind || auth.map !== this.mapId || auth.code !== this.code) {
      throw joinError('BAD_OPTIONS');
    }
    activeRooms.get(auth.playerId)?.evict(auth.playerId);

    const now = this.now();
    const spawn = this.spawnPoint();
    const player = new PlayerState();
    player.id = client.sessionId;
    player.nickname = auth.nickname;
    player.gender = auth.gender;
    player.outfitTop = auth.outfit.top;
    player.outfitBottom = auth.outfit.bottom;
    player.outfitHat = auth.outfit.hat ?? '';
    player.level = auth.level;
    player.x = spawn.x;
    player.z = spawn.z;
    this.state.players.set(client.sessionId, player);
    this.members.set(client.sessionId, {
      playerId: auth.playerId,
      exposed: exposedParts(auth.outfit),
      connected: true,
      holdingBugeo: auth.holdingBugeo,
      moveBudget: 0,
      budgetAt: now,
      limits: createLimits(now),
    });
    activeRooms.set(auth.playerId, this);
    if (this.code !== null) addVillageMember(this.db, this.code, auth.playerId, now);
    if (auth.level >= AFFINITY_LEVELS.length) this.cat.greet(client.sessionId, now);
    this.updateCatTicking();
  }

  override onDrop(client: VillageClient) {
    const member = this.members.get(client.sessionId);
    if (!member) return;
    // 유예 동안 씅질이가 묶여 있지 않게 독점·추격을 먼저 푼다
    member.connected = false;
    this.cat.playerLeft(client.sessionId, this.now());
    this.updateCatTicking();
    const reconnection = this.allowReconnection(client, this.reconnectGraceSec);
    // 아직 완전히 들어오기 전이면 거절된 약속이 온다. 그 경우는 onLeave가 정리한다.
    reconnection.catch(() => undefined);
    this.#reconnections.set(client.sessionId, reconnection);
  }

  override onReconnect(client: VillageClient) {
    this.#reconnections.delete(client.sessionId);
    const member = this.members.get(client.sessionId);
    // 유예 중에 같은 플레이어가 새로 들어와 자리가 정리됐다.
    if (!member) {
      client.leave(ROOM_CLOSE_REPLACED);
      return;
    }
    member.connected = true;
    this.updateCatTicking();
  }

  override onLeave(client: VillageClient) {
    this.removeMember(client.sessionId);
  }

  override onDispose() {
    if (this.code !== null) {
      const rooms = villageRooms.get(this.code);
      rooms?.delete(this);
      if (rooms?.size === 0) villageRooms.delete(this.code);
    }
    if (this.#catTimer !== undefined) clearInterval(this.#catTimer);
    this.#catTimer = undefined;
    if (this.#channel > 0) usedChannels.get(this.mapId)?.delete(this.#channel);
    for (const sessionId of [...this.members.keys()]) this.removeMember(sessionId);
  }

  /** 공개 채널은 기본 상태(장식 없음, 반전 전). 친구 마을은 DB의 판 수·반전 여부로 되살린다. */
  private restoreVillage(code: string): void {
    const village = getVillage(this.db, code);
    if (!village) return;
    const shown = Math.min(village.plays, VILLAGE_DECORATIONS.length);
    for (const deco of VILLAGE_DECORATIONS.slice(0, shown)) this.state.decorations.push(deco.id);
    this.state.revealed = village.revealedAt !== null;
  }

  /** 이 마을에 한 판이 더해졌다: 장식 하나, 10판째면 반전을 접속 중인 모두에게 한 번 */
  applyVillagePlay(play: VillagePlay): void {
    const deco =
      play.decorationIndex === null ? undefined : VILLAGE_DECORATIONS[play.decorationIndex];
    if (deco && !this.state.decorations.includes(deco.id)) this.state.decorations.push(deco.id);
    if (play.revealedNow && !this.state.revealed && this.code !== null) {
      this.state.revealed = true;
      this.broadcast('reveal', { code: this.code } satisfies ServerMessages['reveal']);
    }
  }

  /** 같은 playerId가 다른 연결로 들어왔을 때 이 방의 이전 자리를 정리한다. */
  evict(playerId: string): void {
    for (const [sessionId, member] of [...this.members]) {
      if (member.playerId !== playerId) continue;
      this.#reconnections.get(sessionId)?.reject(new Error('replaced'));
      this.removeMember(sessionId);
      this.clients.get(sessionId)?.leave(ROOM_CLOSE_REPLACED);
    }
  }

  private removeMember(sessionId: string): void {
    const member = this.members.get(sessionId);
    if (!member) return;
    this.#reconnections.delete(sessionId);
    this.cat.playerLeft(sessionId, this.now());
    this.members.delete(sessionId);
    this.state.players.delete(sessionId);
    if (activeRooms.get(member.playerId) === this) activeRooms.delete(member.playerId);
    this.updateCatTicking();
  }

  private handle<K extends MessageType>(
    type: K,
    fn: (
      client: VillageClient,
      member: Member,
      player: PlayerState,
      msg: Received<K>,
      now: number,
    ) => void,
  ): void {
    this.onMessage(type, (client: VillageClient, raw: unknown) => {
      const member = this.members.get(client.sessionId);
      const player = this.state.players.get(client.sessionId);
      if (!member || !player) return;
      if (type === 'chat' && this.kind !== 'friend') return;
      const parsed = clientMessageSchemas[type].safeParse(raw);
      if (!parsed.success) return;
      const now = this.now();
      if (!member.limits[type].take(now)) return;
      fn(client, member, player, parsed.data as Received<K>, now);
    });
  }

  private move(
    client: VillageClient,
    member: Member,
    player: PlayerState,
    to: Received<'move'>,
    now: number,
  ): void {
    const speed = PLAYER_WALK_SPEED * (player.chased ? CHASE_SPEED_FACTOR : 1) * MOVE_SPEED_SLACK;
    const elapsedSec = Math.max(0, now - member.budgetAt) / 1000;
    member.moveBudget = Math.min(speed * MOVE_BUDGET_SEC, member.moveBudget + speed * elapsedSec);
    member.budgetAt = now;

    const from = { x: player.x, z: player.z };
    const distance = Math.hypot(to.x - from.x, to.z - from.z);
    if (distance > member.moveBudget || !pathIsWalkable(MAPS[this.mapId], from, to)) {
      client.send('position', {
        x: player.x,
        z: player.z,
        ry: player.ry,
      } satisfies ServerMessages['position']);
      return;
    }
    member.moveBudget -= distance;
    player.x = to.x;
    player.z = to.z;
    player.ry = to.ry;
  }

  private spawnPoint(): Vec2 {
    const map = MAPS[this.mapId];
    for (let i = 0; i < SPAWN_TRIES; i++) {
      const angle = Math.random() * Math.PI * 2;
      const r = Math.random() * SPAWN_SCATTER;
      const p = { x: map.spawn.x + Math.cos(angle) * r, z: map.spawn.z + Math.sin(angle) * r };
      if (isWalkable(map, p)) return p;
    }
    return { x: map.spawn.x, z: map.spawn.z };
  }
}

/** `defineServer({ rooms: { [VILLAGE_ROOM]: defineVillageRoom(db, guard) } })` */
export function defineVillageRoom(
  db: Db,
  guard: CodeGuard = { codeGuesses: new KeyedLimiter(CODE_GUESS_RULES), trustProxy: false },
) {
  class BoundVillageRoom extends VillageRoom {
    protected override readonly db = db;

    // 매치메이킹 전에 불린다. 여기서 정규화한 code가 그대로 filterBy와 onCreate에 쓰인다.
    static override async onAuth(
      _token: string,
      options: unknown,
      context: AuthContext,
    ): Promise<JoinAuth> {
      const headers = context.headers;
      const peer = headers.get(PEER_ADDRESS_HEADER) || undefined;
      const address = clientAddress((name) => headers.get(name), peer, guard.trustProxy);
      const auth = authorize(db, options, guard, address);
      const raw = options as Record<string, unknown>;
      if (auth.code === null) delete raw.code;
      else raw.code = auth.code;
      return auth;
    }
  }
  return defineRoom(BoundVillageRoom).filterBy(['kind', 'map', 'code']);
}
