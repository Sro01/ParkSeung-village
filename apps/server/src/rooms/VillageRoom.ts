import { defineRoom, Room, ServerError, type Client, type Deferred } from '@colyseus/core';
import {
  CHANNEL_CAPACITY,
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
} from '@psv/shared';
import type { z } from 'zod';
import type { Db } from '../db/database';
import { addVillageMember, getVillage } from '../db/villages';
import { TokenBucket, type RateRule } from './rateLimit';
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
  chat: { burst: 1, perSec: 1 / 1.5 },
  profile: { burst: 3, perSec: 0.5 },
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
}

/** 서버 메모리에만 두는 주민 정보. 키는 공개 id(세션 id). */
export interface Member {
  playerId: string;
  exposed: BodyPart[];
  moveBudget: number;
  budgetAt: number;
  limits: Record<MessageType, TokenBucket>;
}

type VillageClient = Client<{ auth: JoinAuth }>;

function joinError(kind: RoomJoinError): ServerError {
  const e = ROOM_JOIN_ERRORS[kind];
  return new ServerError(e.code, e.message);
}

function authorize(db: Db, options: unknown): JoinAuth {
  const parsed = joinOptionsSchema.safeParse(options);
  if (!parsed.success) throw joinError('BAD_OPTIONS');
  const o = parsed.data;
  const nickname = o.nickname.trim();
  if (!isNicknameAllowed(nickname) || !outfitFitsGender(o.outfit, o.gender)) {
    throw joinError('BAD_OPTIONS');
  }
  let code: string | null = null;
  if (o.kind === 'friend') {
    code = normalizeCode(o.code ?? '', VILLAGE_CODE_LENGTH);
    // 없는 코드로 새 마을을 몰래 만들지 않는다. 형식이 틀린 코드도 같은 "없는 마을"이다.
    if (code === null || !getVillage(db, code)) throw joinError('NO_VILLAGE');
  }
  return { ...o, nickname, code };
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

/**
 * 공개 채널·친구 마을 공용 방. DB가 필요하므로 `defineVillageRoom(db)`로 등록한다.
 * Task 10·11은 이 클래스에 씅질이·장식을 얹는다.
 */
export abstract class VillageRoom extends Room<{ state: RoomState; client: VillageClient }> {
  protected abstract readonly db: Db;

  override state = new RoomState();
  /** 서버 메모리의 주민 정보(원본 playerId, 노출 부위 등). 키는 공개 id. */
  readonly members = new Map<string, Member>();
  /** 연결이 끊긴 뒤 같은 자리로 돌아올 수 있는 시간(초). */
  reconnectGraceSec = RECONNECT_GRACE_SEC;

  kind: RoomKind = 'public';
  mapId: MapId = 'parkseung';
  code: string | null = null;
  #channel = 0;
  readonly #reconnections = new Map<string, Deferred<Client>>();

  override onCreate(options: unknown) {
    const o = roomOptionsSchema.parse(options);
    this.kind = o.kind;
    this.mapId = o.map;
    this.code = o.kind === 'friend' ? (o.code ?? null) : null;
    this.maxClients = o.kind === 'public' ? CHANNEL_CAPACITY : FRIEND_CAPACITY;
    this.maxMessagesPerSecond = MAX_MESSAGES_PER_SEC;
    this.setPatchRate(PATCH_RATE_MS);

    const mapLabel = MAP_LABELS[o.map];
    if (this.code === null) {
      this.#channel = takeChannelNumber(o.map);
      this.state.channelLabel = `${mapLabel} ${this.#channel}채널`;
    } else {
      this.state.channelLabel = `${mapLabel} · ${this.code}`;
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
      if (!outfitFitsGender(msg.outfit, player.gender as Gender)) return;
      player.outfitTop = msg.outfit.top;
      player.outfitBottom = msg.outfit.bottom;
      player.outfitHat = msg.outfit.hat ?? '';
      player.level = msg.level;
      member.exposed = exposedParts(msg.outfit);
    });
  }

  override onJoin(client: VillageClient) {
    const auth = client.auth;
    // joinById로 다른 방에 끼어드는 것을 막는다: 검증한 옵션이 이 방과 같아야 한다.
    if (!auth || auth.kind !== this.kind || auth.map !== this.mapId || auth.code !== this.code) {
      throw joinError('BAD_OPTIONS');
    }
    activeRooms.get(auth.playerId)?.evict(auth.playerId);

    const now = Date.now();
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
      moveBudget: 0,
      budgetAt: now,
      limits: createLimits(now),
    });
    activeRooms.set(auth.playerId, this);
    if (this.code !== null) addVillageMember(this.db, this.code, auth.playerId, now);
  }

  override onDrop(client: VillageClient) {
    if (!this.members.has(client.sessionId)) return;
    const reconnection = this.allowReconnection(client, this.reconnectGraceSec);
    // 아직 완전히 들어오기 전이면 거절된 약속이 온다. 그 경우는 onLeave가 정리한다.
    reconnection.catch(() => undefined);
    this.#reconnections.set(client.sessionId, reconnection);
  }

  override onReconnect(client: VillageClient) {
    this.#reconnections.delete(client.sessionId);
    // 유예 중에 같은 플레이어가 새로 들어와 자리가 정리됐다.
    if (!this.members.has(client.sessionId)) client.leave(ROOM_CLOSE_REPLACED);
  }

  override onLeave(client: VillageClient) {
    this.removeMember(client.sessionId);
  }

  override onDispose() {
    if (this.#channel > 0) usedChannels.get(this.mapId)?.delete(this.#channel);
    for (const sessionId of [...this.members.keys()]) this.removeMember(sessionId);
  }

  /** 같은 playerId가 다른 연결로 들어왔을 때 이 방의 이전 자리를 정리한다. */
  evict(playerId: string): void {
    for (const [sessionId, member] of [...this.members]) {
      if (member.playerId !== playerId) continue;
      this.removeMember(sessionId);
      this.#reconnections.get(sessionId)?.reject(new Error('replaced'));
      this.#reconnections.delete(sessionId);
      this.clients.get(sessionId)?.leave(ROOM_CLOSE_REPLACED);
    }
  }

  private removeMember(sessionId: string): void {
    const member = this.members.get(sessionId);
    if (!member) return;
    this.members.delete(sessionId);
    this.state.players.delete(sessionId);
    if (activeRooms.get(member.playerId) === this) activeRooms.delete(member.playerId);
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
      const now = Date.now();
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

/** `defineServer({ rooms: { [VILLAGE_ROOM]: defineVillageRoom(db) } })` */
export function defineVillageRoom(db: Db) {
  class BoundVillageRoom extends VillageRoom {
    protected override readonly db = db;

    // 매치메이킹 전에 불린다. 여기서 정규화한 code가 그대로 filterBy와 onCreate에 쓰인다.
    static override async onAuth(_token: string, options: unknown): Promise<JoinAuth> {
      const auth = authorize(db, options);
      const raw = options as Record<string, unknown>;
      if (auth.code === null) delete raw.code;
      else raw.code = auth.code;
      return auth;
    }
  }
  return defineRoom(BoundVillageRoom).filterBy(['kind', 'map', 'code']);
}
