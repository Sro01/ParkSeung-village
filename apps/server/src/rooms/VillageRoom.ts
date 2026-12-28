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
  clientMessageSchemas,
  DEFAULT_HOME_STYLE,
  exposedParts,
  FRIEND_CAPACITY,
  furnitureDef,
  GROUND_SEAT,
  HOME_CAPACITY,
  HOUSE_RADIUS,
  EVENT_MAP,
  isNicknameAllowed,
  isWalkable,
  isXmasOpen,
  joinOptionsSchema,
  MAPS,
  normalizeCode,
  outfitFitsGender,
  packSnow,
  PUBLIC_SEATED_MAX_MS,
  RECONNECT_GRACE_SEC,
  ROOM_CLOSE_EVENT_ENDED,
  ROOM_CLOSE_REPLACED,
  ROOM_JOIN_ERRORS,
  ROOM_LIGHT_ID,
  SNOWBALL_MAX,
  SNOWBALL_REFILL_MS,
  VILLAGE_CODE_LENGTH,
  XMAS_ENDS_AT,
  type BodyPart,
  type Gender,
  type HomeStyle,
  type MapDef,
  type MapId,
  type Outfit,
  type PlayerProgress,
  type RoomJoinError,
  type RoomKind,
  type SeatPose,
  type ServerMessages,
  type Vec2,
  type VillagePlay,
  type PlacedFurniture,
  VILLAGE_DECORATIONS,
} from '@psv/shared';
import {
  createHomeMaps,
  createRng,
  findPath,
  homeSeats,
  JUMP_MS,
  mapSeats,
  onIce,
  portalArrival,
  sanitizeLayout,
  sanitizeStyle,
  SEAT_REACH_M,
  seatByKey,
  seatDistance,
  seatsBlockedByCat,
  standSpot,
  walkSpeed,
  type CatPlayerView,
  type GuestHome,
  type SeatSpot,
} from '@psv/game-core';
import { z } from 'zod';
import type { Db } from '../db/database';
import { claimHouse, housesOf, villageHouses } from '../db/houses';
import { getPlayerProgress } from '../db/players';
import { saveVillageSnowmen, villageSnowmen } from '../db/snowmen';
import { addVillageMember, getVillage, isVillageMember } from '../db/villages';
import { homeIdOf } from '../homeId';
import {
  clientAddress,
  CODE_GUESS_RULES,
  KeyedLimiter,
  PEER_ADDRESS_HEADER,
  TokenBucket,
  type RateRule,
} from '../rateLimit';
import { CAT_TICK_MS, CatController } from './catController';
import { EventClock } from './eventClock';
import { SnowController, type SnowmanStore } from './snowController';
import { HouseResidentState, PlayerState, RoomState, snapToState } from './state';
import { TreatController } from './treatController';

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
// 앉거나 집을 고르는 주민의 마지막 이동이 서버에 늦게 닿을 수 있어 닿는 거리에 더해 주는 거리(m)
const REACH_SLACK = 0.5;
// 이어 뛴 두 번이 지연 차이로 붙어서 닿아도 받아 주는 시간
const JUMP_JITTER_MS = 150;
const HOP_GAP_MS = 300;
const HOME_GUEST_CAPACITY = HOME_CAPACITY - 1;

type MessageType = keyof typeof clientMessageSchemas;
type Received<K extends MessageType> = z.output<(typeof clientMessageSchemas)[K]>;

const RATES: Record<MessageType, RateRule> = {
  move: { burst: 5, perSec: 20 },
  emote: { burst: 3, perSec: 1 },
  phrase: { burst: 3, perSec: 1 },
  chat: { burst: 1, perSec: 1000 / CHAT_INTERVAL_MS },
  profile: { burst: 3, perSec: 0.5 },
  interact: { burst: 3, perSec: 2 },
  patResult: { burst: 2, perSec: 1 },
  requestExclusive: { burst: 2, perSec: 0.5 },
  endExclusive: { burst: 2, perSec: 1 },
  ignoreDemand: { burst: 2, perSec: 1 },
  homeLayout: { burst: 5, perSec: 3 },
  inviteCat: { burst: 5, perSec: 3 },
  seat: { burst: 5, perSec: 3 },
  switchLight: { burst: 5, perSec: 3 },
  claimHouse: { burst: 3, perSec: 1 },
  jump: { burst: 2, perSec: 2 },
  throwSnow: { burst: SNOWBALL_MAX, perSec: 1000 / SNOWBALL_REFILL_MS },
  rollSnow: { burst: 3, perSec: 2 },
  dropSnow: { burst: 3, perSec: 2 },
  decorateSnowman: { burst: 5, perSec: 3 },
  removeSnowman: { burst: 3, perSec: 1 },
  takeTreat: { burst: 3, perSec: 1 },
  eatTreat: { burst: 3, perSec: 2 },
  stowTreat: { burst: 3, perSec: 2 },
};

const MAP_LABELS: Record<Exclude<MapId, 'myroom'>, string> = {
  parkseung: '박승마을',
  dong101: '101동',
  xmas: '크리스마스 마을',
};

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
  /** 마이룸일 때만: 그 집의 공개 id와 주인의 원본 playerId */
  home: { id: string; ownerId: string } | null;
  /** 박승마을로 돌아올 때 방금 나온 집의 homeId */
  fromHome?: string | undefined;
  /** 방금 떠나온 맵 */
  fromMap?: MapId | undefined;
}

/** 서버 메모리에만 두는 주민 정보. 키는 공개 id(세션 id). */
export interface Member {
  playerId: string;
  exposed: BodyPart[];
  /** 지금 연결돼 있는지(재접속 유예 중이면 false: 씅질이는 없는 사람으로 본다) */
  connected: boolean;
  moveBudget: number;
  budgetAt: number;
  /** 마지막으로 뛰어오른 때(ms). 뜬 높이는 game-core `jumpHeight(지금 - jumpedAt)` */
  jumpedAt: number;
  /** 앞 점프에서 내리자마자(HOP_GAP_MS 안에) 또 뛴 것인지 */
  hopping: boolean;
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

/** 이벤트 맵이 닫히는 시각(ms) */
export interface EventPeriod {
  endsAt: number;
}

function authorize(
  db: Db,
  options: unknown,
  guard: CodeGuard,
  event: EventPeriod,
  address: string | undefined,
): JoinAuth {
  const parsed = joinOptionsSchema.safeParse(options);
  if (!parsed.success) throw joinError('BAD_OPTIONS');
  const o = parsed.data;
  const nickname = o.nickname.trim();
  if (!isNicknameAllowed(nickname) || !outfitFitsGender(o.outfit, o.gender)) {
    throw joinError('BAD_OPTIONS');
  }
  if (o.map === EVENT_MAP && !isXmasOpen(Date.now(), event.endsAt)) throw joinError('EVENT_ENDED');
  let code: string | null = null;
  let home: JoinAuth['home'] = null;
  if (o.map === 'myroom' && o.kind !== 'friend') throw joinError('BAD_OPTIONS');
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
    if (o.map === 'myroom') home = findHome(db, code, o.playerId, o.home);
    // 마이룸은 손님 자리만 센다. 주인은 언제나 들어온다
    const full = home
      ? home.ownerId !== o.playerId &&
        (homeRooms.get(home.id)?.guestSeatsExcept(o.playerId) ?? 0) >= HOME_GUEST_CAPACITY
      : openVillageRoom(code, o.map)?.hasReachedMaxClients();
    if (full) throw joinError('VILLAGE_FULL');
  }
  return { ...o, nickname, code, home };
}

function findHome(
  db: Db,
  code: string,
  playerId: string,
  homeId = homeIdOf(playerId),
): NonNullable<JoinAuth['home']> {
  const owner = villageHouses(db, code).find((r) => homeIdOf(r.playerId) === homeId);
  if (!owner) throw joinError('NO_HOME');
  return { id: homeId, ownerId: owner.playerId };
}

// homeId → 열려 있는 마이룸. 주인의 집은 마을이 여럿이어도 하나다.
const homeRooms = new Map<string, VillageRoom>();

/** 지금 그 집에 연결돼 있는 사람 수 */
function countHomeVisitors(homeId: string): number {
  return [...(homeRooms.get(homeId)?.members.values() ?? [])].filter((m) => m.connected).length;
}

// 친구 마을 코드 → 열려 있는 방들(박승마을·101동). 점수·문패 알림과 정원 검사에 쓴다.
const villageRooms = new Map<string, Set<VillageRoom>>();

function openVillageRoom(code: string, map: MapId): VillageRoom | undefined {
  for (const room of villageRooms.get(code) ?? []) if (room.mapId === map) return room;
  return undefined;
}

/** 마을 발전도가 한 판 늘면(routes의 onVillagePlay) 그 마을의 열린 방 모두에 반영한다. */
export function notifyVillagePlay(code: string, play: VillagePlay): void {
  for (const room of villageRooms.get(code) ?? []) room.applyVillagePlay(play);
}

/** 그 사람의 자리나 닉네임이 바뀌면 열린 마을 모두의 문패를 DB에 맞춘다 */
export function syncResident(db: Db, playerId: string): void {
  const houses = housesOf(db, playerId);
  for (const [code, rooms] of villageRooms)
    for (const room of rooms) {
      room.setResident(playerId, houses.get(code));
      room.renameSnowmanMaker(playerId);
    }
}

/** 이전 코드로 두 사람이 합쳐지면 열린 방이 들고 있는 눈사람 임자도 옮긴다(DB는 routes가 옮긴다) */
export function notifyPlayerMerged(fromId: string, toId: string): void {
  for (const rooms of villageRooms.values())
    for (const room of rooms) room.snow?.mergePlayer(fromId, toId);
}

// homeOwnerId는 onAuth가 채운다(클라이언트가 보낸 값은 덮어쓴다)
const roomOptionsSchema = joinOptionsSchema
  .pick({ kind: true, map: true, code: true, home: true })
  .extend({ homeOwnerId: z.string().optional() });

// 같은 프로세스 안에서 playerId가 지금 머무는 방. 다른 연결로 다시 들어오면 이전 자리를 정리한다.
const activeRooms = new Map<string, VillageRoom>();

/** 저장된 닉네임. 백업 전이라 없으면 지금 방에 있는 그 사람의 것 */
function residentNickname(playerId: string, saved: PlayerProgress | null): string {
  return saved?.nickname ?? activeRooms.get(playerId)?.nicknameOf(playerId) ?? '이웃';
}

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
  protected abstract readonly eventPeriod: EventPeriod;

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
  /** 마시멜로·핫초코(onCreate에서 만든다) */
  treats!: TreatController;
  /** 눈 놀이 맵(`MapDef.snow`)에만 있다 */
  snow: SnowController | null = null;
  #event: EventClock | null = null;

  kind: RoomKind = 'public';
  mapId: MapId = 'parkseung';
  /** 친구 마을의 코드. 마이룸은 여러 마을 주민이 함께 쓰므로 null */
  code: string | null = null;
  #home: (GuestHome & { id: string; ownerId: string; layout: PlacedFurniture[] }) | null = null;
  /** 이 맵에서 앉을 수 있는 자리 전부. 마이룸은 배치가 바뀔 때 다시 만든다 */
  #seats: readonly SeatSpot[] = [];
  #channel = 0;
  readonly #reconnections = new Map<string, Deferred<Client>>();
  #catTimer: NodeJS.Timeout | undefined;

  override onCreate(options: unknown) {
    const o = roomOptionsSchema.parse(options);
    this.kind = o.kind;
    this.mapId = o.map;
    this.maxClients = o.kind === 'public' ? CHANNEL_CAPACITY : FRIEND_CAPACITY;
    this.maxMessagesPerSecond = MAX_MESSAGES_PER_SEC;
    this.setPatchRate(PATCH_RATE_MS);
    if (o.map === 'myroom') this.openHome(o.home, o.homeOwnerId);
    else this.openVillage(o.map, o.kind === 'friend' ? (o.code ?? null) : null);
    this.cat = this.createCat();
    this.treats = new TreatController(
      {
        state: this.state,
        now: () => this.now(),
        bodyOf: (player) => this.seatOf(player) ?? player,
        broadcast: (type, message) => this.broadcast(type, message),
        onFirstSip: (publicId) => this.snow?.dry(publicId),
      },
      MAPS[this.mapId].treats,
      REACH_SLACK,
    );
    if (MAPS[this.mapId].snow) this.snow = this.createSnow(MAPS[this.mapId]);
    if (this.mapId === EVENT_MAP) this.#event = this.watchEvent();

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
    this.handle('homeLayout', (_client, member, _player, msg) => {
      if (this.isHomeOwner(member)) this.setHomeLayout(msg.layout, msg.style);
    });
    this.handle('seat', (client, _member, player, msg, now) => {
      if (msg.seat === null) {
        this.setSeat(player, '');
        this.cat.stoodUp(client.sessionId, now);
      } else if (this.canSit(client.sessionId, player, msg.seat)) this.setSeat(player, msg.seat);
    });
    this.handle('jump', (client, member, player, _msg, now) => {
      if (now - member.jumpedAt < JUMP_MS - JUMP_JITTER_MS || !this.canJump(player)) return;
      member.hopping = now - member.jumpedAt < JUMP_MS + HOP_GAP_MS;
      member.jumpedAt = now;
      this.broadcast('jump', { from: client.sessionId } satisfies ServerMessages['jump'], {
        except: client,
      });
    });
    this.handle('switchLight', (_client, _member, _player, msg) => {
      this.switchLight(msg.id, msg.on);
    });
    this.handle('takeTreat', (client, _member, _player, msg) => {
      this.treats.take(client.sessionId, msg.kind);
    });
    this.handle('eatTreat', (client) => this.treats.eat(client.sessionId));
    this.handle('stowTreat', (client) => this.treats.stow(client.sessionId));
    this.handle('inviteCat', (client, member, player, msg) => {
      if (!this.#home) return;
      // 집사(7단계)면 손님도 부르고 배웅한다. 집사가 아닌 주인은 배웅만 한다
      const butler = player.level >= AFFINITY_LEVELS.length;
      if (!butler && (msg.here || !this.isHomeOwner(member))) return;
      this.inviteCat(client.sessionId, msg.here);
    });
    this.handle('throwSnow', (_client, _member, player, msg) => {
      this.snow?.throwSnow(player.id, player, msg.ry, msg.lift);
    });
    this.handle('rollSnow', (_client, _member, player) => this.snow?.startRolling(player));
    this.handle('dropSnow', (_client, _member, player, msg) => {
      this.snow?.drop(player.id, player, msg?.discard === true);
    });
    this.handle('decorateSnowman', (_client, _member, player, msg) => {
      this.snow?.decorate(player, msg.id, msg.look);
    });
    this.handle('removeSnowman', (_client, _member, player, msg) => {
      this.snow?.remove(player.id, player, msg.id);
    });
    // 답이 닿을 때 문패가 이미 바뀌어 있게 다음 상태 패치 뒤에 보낸다
    const answerClaim = (client: VillageClient, result: ServerMessages['claimResult']) =>
      client.send('claimResult', result, { afterNextPatch: true });
    this.handle(
      'claimHouse',
      (client, member, player, { house }, now) =>
        answerClaim(client, this.claimHouse(member, player, house, now)),
      (client, { house }) => answerClaim(client, { house, ok: false, reason: 'REJECTED' }),
    );
  }

  private createCat(): CatController {
    return new CatController(
      this.catPort(),
      this.#home?.maps.cat ?? MAPS[this.mapId],
      // 방마다 다른 씨앗: 같은 날이라도 방마다 씅질이의 자잘한 움직임은 다르다
      createRng(this.roomId),
      this.now(),
      this.kind === 'public' ? PUBLIC_SEATED_MAX_MS : undefined,
      this.#home,
    );
  }

  private createSnow(map: MapDef): SnowController {
    const { code, db } = this;
    const store: SnowmanStore | null =
      code === null
        ? null
        : {
            load: () =>
              villageSnowmen(db, code).map((s) => ({
                ...s,
                makers: s.makers.map(({ playerId, nickname }) => ({
                  playerId,
                  nickname: getPlayerProgress(db, playerId)?.nickname ?? nickname,
                })),
              })),
            save: (snowmen) => saveVillageSnowmen(db, code, snowmen),
          };
    return new SnowController(
      {
        state: this.state,
        members: this.members,
        now: () => this.now(),
        autoTick: () => this.autoTick,
        bodyOf: (player) => this.seatOf(player) ?? player,
        settled: (player) => this.isSettled(player),
        handsTaken: (publicId) => this.treats.stow(publicId),
        froze: (publicId) => {
          this.treats.stow(publicId);
          this.cat.cancelRequest(publicId, this.now());
        },
        send: (publicId, type, message) => {
          this.clients.get(publicId)?.send(type, message);
        },
        broadcast: (message) => {
          const { type, body } = packSnow(message);
          this.broadcast(type, body);
        },
      },
      map,
      store,
    );
  }

  /** 앉아 있거나(맨바닥에서 씅질이를 앉힌 것 포함) 씅질이를 안거나 산책시키는 중인지 */
  private isSettled(player: PlayerState): boolean {
    return player.seat !== '' || player.exclusive !== '' || this.isUnderCat(player);
  }

  /** 씅질이가 무릎이나 배 위에 올라와 있다 */
  private isUnderCat({ id }: PlayerState): boolean {
    const { targetId, state } = this.state.cat;
    return targetId === id && (state === 'lapSit' || state === 'bellyNap');
  }

  private canJump(player: PlayerState): boolean {
    const { frozen, roll, treat } = player;
    return !frozen && roll === 0 && treat !== 'marshmallow' && !this.isSettled(player);
  }

  private watchEvent(): EventClock {
    return new EventClock(this.eventPeriod.endsAt, {
      now: () => this.now(),
      ended: () => {
        // 재접속을 기다리는 사람은 알림을 못 받으니 자리를 바로 정리한다
        for (const [id, member] of [...this.members])
          if (!member.connected) this.kick(id, ROOM_CLOSE_EVENT_ENDED);
        this.broadcast('eventEnded', {} satisfies ServerMessages['eventEnded']);
      },
      close: () => {
        for (const id of [...this.members.keys()]) this.kick(id, ROOM_CLOSE_EVENT_ENDED);
      },
    });
  }

  /** 저장된 닉네임이 바뀌었으면 그 사람이 만든 눈사람의 이름표도 고친다 */
  renameSnowmanMaker(playerId: string): void {
    if (!this.snow) return;
    const nickname = getPlayerProgress(this.db, playerId)?.nickname;
    if (nickname !== undefined) this.snow.renameMaker(playerId, nickname);
  }

  private openVillage(map: Exclude<MapId, 'myroom'>, code: string | null): void {
    this.code = code;
    this.#seats = mapSeats(MAPS[map]);
    const mapLabel = MAP_LABELS[map];
    if (this.code === null) {
      this.#channel = takeChannelNumber(map);
      this.state.channelLabel = `${mapLabel} ${this.#channel}채널`;
      // 공개 채널은 다 열린 마을: 장식은 전부, 반전 연출(state.revealed)은 친구 마을 전용
      for (const deco of VILLAGE_DECORATIONS) this.state.decorations.push(deco.id);
    } else {
      // 동시에 들어온 두 요청이 정원 검사를 함께 통과해도 같은 마을·맵의 두 번째 방은 만들지 않는다
      if (openVillageRoom(this.code, map)) throw joinError('VILLAGE_FULL');
      const rooms = villageRooms.get(this.code) ?? new Set<VillageRoom>();
      rooms.add(this);
      villageRooms.set(this.code, rooms);
      this.state.channelLabel = `${mapLabel} · ${this.code}`;
      this.state.code = this.code;
      this.restoreVillage(this.code);
    }
  }

  private openHome(id: string | undefined, ownerId: string | undefined): void {
    if (id === undefined || ownerId === undefined) throw joinError('BAD_OPTIONS');
    if (homeRooms.has(id)) throw joinError('VILLAGE_FULL');
    homeRooms.set(id, this);
    // 정원은 guestSeatsExcept와 onJoin이 지킨다. 여기서 막으면 주인의 끊긴 자리·쓰지 않은 예약이 방을 잠가 주인이 못 들어온다
    this.maxClients = Infinity;
    const saved = getPlayerProgress(this.db, ownerId);
    const layout = saved ? sanitizeLayout(saved.homeLayout, saved.ownedItems) : [];
    this.#home = { id, ownerId, layout, occupied: new Set(), maps: createHomeMaps(layout) };
    this.#seats = homeSeats(layout);
    this.state.homeLayout = JSON.stringify(layout);
    this.setHomeStyle(sanitizeStyle(saved?.homeStyle ?? DEFAULT_HOME_STYLE, saved?.ownedItems));
    this.setHomeOwnerName(residentNickname(ownerId, saved));
    this.state.homeId = id;
    this.state.catHere = false;
  }

  /** 마이룸 손님이 차지한 자리(들어오는 중·재접속을 기다리는 자리 포함). 들어오려는 본인의 옛 자리는 뺀다 */
  guestSeatsExcept(playerId: string): number {
    // 예약 자리를 세는 공개 API가 없다: [입장 옵션, auth, …]
    const reserved = (this as unknown as { _reservedSeats: Record<string, [unknown, JoinAuth]> })
      ._reservedSeats;
    const seats = [...this.clients.map((c) => c.auth), ...Object.values(reserved).map((r) => r[1])];
    return seats.filter(
      (auth) => auth?.playerId !== this.#home?.ownerId && auth?.playerId !== playerId,
    ).length;
  }

  private setHomeOwnerName(nickname: string): void {
    this.state.homeOwnerName = nickname;
    this.state.channelLabel = `${nickname}네 집`;
  }

  /** 주민이 다니는 맵(마이룸은 가구가 막는다) */
  private get walkMap(): MapDef {
    return this.#home?.maps.walk ?? MAPS[this.mapId];
  }

  private isHomeOwner(member: Member): boolean {
    return this.#home !== null && member.playerId === this.#home.ownerId;
  }

  private setHomeStyle({ wall, floor, frame }: HomeStyle): void {
    this.state.homeWall = wall;
    this.state.homeFloor = floor;
    this.state.homeFrame = frame;
  }

  /** 손이 닿는 빈자리이고 씅질이와 겹치지 않는지. 안거나 산책하거나 쫓기는 중에는 못 앉는다 */
  private canSit(publicId: string, player: PlayerState, key: string): boolean {
    if (player.exclusive !== '' || player.chased || player.frozen) return false;
    if (key === GROUND_SEAT) return !this.isUnderCat(player);
    const seat = seatByKey(this.#seats, key);
    if (!seat) return false;
    if (seatDistance(seat, player) > SEAT_REACH_M + REACH_SLACK) return false;
    for (const [other, p] of this.state.players)
      if (other !== publicId && p.seat === key) return false;
    const { cat, catHere } = this.state;
    return !this.#home || !catHere || !seatsBlockedByCat(this.#home.layout, cat).has(key);
  }

  private setSeat(player: PlayerState, key: string): void {
    if (player.seat === key) return;
    player.seat = key;
    if (key !== '') this.snow?.stopRolling(player);
    this.updateHome();
  }

  private seatOf(player: PlayerState): SeatSpot | null {
    return player.seat === '' ? null : seatByKey(this.#seats, player.seat);
  }

  /** 배치와 앉은 사람에 통행 격자와 씅질이를 맞춘다 */
  private updateHome(): void {
    const home = this.#home;
    if (!home) return;
    home.occupied = new Set([...this.state.players.values()].map((p) => p.seat));
    home.maps.setLayout(home.layout, home.occupied);
    if (this.state.catHere) this.cat.homeChanged(this.now());
  }

  private switchLight(id: string, on: boolean): void {
    const placed = this.#home?.layout.some((item) => item.id === id);
    if (!this.#home || (id !== ROOM_LIGHT_ID && !(placed && furnitureDef(id)?.switchable))) return;
    const { lightsOff } = this.state;
    const at = lightsOff.indexOf(id);
    if (on && at >= 0) lightsOff.splice(at, 1);
    else if (!on && at < 0) lightsOff.push(id);
  }

  private setHomeLayout(sent: readonly PlacedFurniture[], style: HomeStyle): void {
    const home = this.#home;
    if (!home) return;
    this.setHomeStyle(sanitizeStyle(style));
    const layout = sanitizeLayout(sent);
    const before = this.#seats;
    this.#seats = homeSeats(layout);
    home.layout = layout;
    this.state.homeLayout = JSON.stringify(layout);
    for (const player of this.state.players.values()) {
      const was = seatByKey(before, player.seat);
      const now = this.seatOf(player);
      if (was?.x !== now?.x || was?.z !== now?.z || was?.ry !== now?.ry) player.seat = '';
    }
    this.updateHome();
    const { lightsOff } = this.state;
    for (const id of [...lightsOff]) {
      if (id !== ROOM_LIGHT_ID && !layout.some((item) => item.id === id))
        lightsOff.splice(lightsOff.indexOf(id), 1);
    }
    const { walk } = home.maps;
    for (const [id, player] of this.state.players) {
      if (findPath(walk, { x: player.x, z: player.z }, walk.spawn)) continue;
      // 앉아 있으면 일어나 설 곳만 옮긴다
      const seat = this.seatOf(player);
      const to = (seat && standSpot(walk, seat, player)) ?? walk.spawn;
      player.x = to.x;
      player.z = to.z;
      this.sendPosition(id, player);
    }
  }

  private inviteCat(inviterId: string, here: boolean): void {
    if (here === this.state.catHere) return;
    if (here) {
      // 부를 때마다 새로 만들어 문 앞에서 들어온다
      this.cat = this.createCat();
      this.state.catHere = true;
      this.cat.greet(inviterId, this.now());
    } else {
      this.cat.dismiss(this.now());
      this.state.catHere = false;
    }
    this.updateCatTicking();
  }

  private claimHouse(
    member: Member,
    player: PlayerState,
    house: number,
    now: number,
  ): ServerMessages['claimResult'] {
    const rejected = { house, ok: false, reason: 'REJECTED' } as const;
    // 집이 있는 맵은 박승마을뿐이다
    const door = MAPS[this.mapId].houses[house]?.door;
    if (this.code === null || !door) return rejected;
    if (Math.hypot(player.x - door.x, player.z - door.z) > HOUSE_RADIUS + REACH_SLACK)
      return rejected;
    try {
      // 이전 코드로 합쳐져 없어진 사람의 남은 연결이 자리를 되살리지 않게 주민인지 본다
      if (!isVillageMember(this.db, this.code, member.playerId)) return rejected;
      if (!claimHouse(this.db, this.code, member.playerId, house, now))
        return { house, ok: false, reason: 'TAKEN' };
      syncResident(this.db, member.playerId);
    } catch (err) {
      console.error('집 자리 잡기 실패', err);
      return rejected;
    }
    return { house, ok: true };
  }

  /** 문패 하나를 지금 값으로 맞춘다. house가 없으면 뗀다 */
  setResident(playerId: string, house: number | undefined): void {
    if (this.mapId !== 'parkseung') return;
    const { residents } = this.state;
    const homeId = homeIdOf(playerId);
    if (house === undefined) {
      if (residents.has(homeId)) residents.delete(homeId);
      return;
    }
    const resident = residents.get(homeId) ?? new HouseResidentState();
    resident.homeId = homeId;
    resident.house = house;
    resident.nickname = residentNickname(playerId, getPlayerProgress(this.db, playerId));
    resident.visitors = countHomeVisitors(homeId);
    if (!residents.has(homeId)) residents.set(homeId, resident);
  }

  /** 이 방에 있는 그 사람의 닉네임 */
  nicknameOf(playerId: string): string | undefined {
    for (const [id, member] of this.members)
      if (member.playerId === playerId) return this.state.players.get(id)?.nickname;
    return undefined;
  }

  /** 연결된 주민이 늘거나 줄었다: 씅질이를 깨우거나 재우고, 마이룸이면 문패의 인원을 고친다 */
  private presenceChanged(): void {
    this.updateCatTicking();
    if (!this.#home) return;
    const { id } = this.#home;
    const visitors = countHomeVisitors(id);
    for (const rooms of villageRooms.values()) {
      for (const room of rooms) {
        const resident = room.state.residents.get(id);
        if (resident) resident.visitors = visitors;
      }
    }
  }

  private sendPosition(publicId: string, { x, z, ry }: PlayerState): void {
    this.clients.get(publicId)?.send('position', { x, z, ry } satisfies ServerMessages['position']);
  }

  /** 씅질이 한 틱(10Hz). 연결된 주민만 씅질이에게 보인다 */
  tickCat(): void {
    const views: CatPlayerView[] = [];
    for (const [id, member] of this.members) {
      const p = this.state.players.get(id);
      if (!p || !member.connected) continue;
      const stand = { x: p.x, z: p.z };
      const seat = this.seatOf(p);
      views.push({
        id,
        ...(seat ? { pos: { x: seat.x, z: seat.z }, stand } : { pos: stand }),
        level: p.level,
        exposed: member.exposed,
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

  // 빈 방(재접속 유예 중인 사람만 남은 경우 포함)과 씅질이가 없는 마이룸에서는 씅질이를 멈춰 CPU를 아낀다.
  private updateCatTicking(): void {
    const awake = this.state.catHere && [...this.members.values()].some((m) => m.connected);
    if (awake && this.#catTimer === undefined) {
      this.cat.resume(this.now());
      this.#catTimer = setInterval(() => {
        if (this.autoTick) this.tickCat();
      }, CAT_TICK_MS);
    } else if (!awake && this.#catTimer !== undefined) {
      clearInterval(this.#catTimer);
      this.#catTimer = undefined;
    }
  }

  private catPort() {
    return {
      state: this.state,
      playerIdOf: (publicId: string) => this.members.get(publicId)?.playerId,
      bodyOf: (player: PlayerState) => this.seatOf(player) ?? player,
      standUp: (player: PlayerState, keep: readonly SeatPose[] = []) => {
        // 앉은 채 할 수 없는 일(추격·안기·산책)은 손도 비워야 한다
        if (keep.length === 0) this.treats.stow(player.id);
        // 쫓기거나 씅질이를 데려가거나 무릎에 앉히는 때라 눈덩이도 놓친다
        this.snow?.stopRolling(player);
        const pose = player.seat === GROUND_SEAT ? 'sit' : this.seatOf(player)?.pose;
        if (pose && !keep.includes(pose)) this.setSeat(player, '');
      },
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
    if (
      !auth ||
      auth.kind !== this.kind ||
      auth.map !== this.mapId ||
      (this.#home ? auth.home?.id !== this.#home.id : auth.code !== this.code)
    ) {
      throw joinError('BAD_OPTIONS');
    }
    if (this.#event?.over) throw joinError('EVENT_ENDED');
    // 동시에 온 손님들이 onAuth의 정원 검사를 함께 통과했을 수 있다
    if (this.#home && auth.playerId !== this.#home.ownerId) {
      const others = [...this.members.values()].filter(
        (m) => !this.isHomeOwner(m) && m.playerId !== auth.playerId,
      );
      if (others.length >= HOME_GUEST_CAPACITY) throw joinError('VILLAGE_FULL');
    }
    activeRooms.get(auth.playerId)?.evict(auth.playerId);

    const now = this.now();
    const spawn = this.spawnPoint(auth);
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
    player.ry = spawn.ry;
    if (this.kind === 'friend') player.homeId = homeIdOf(auth.playerId);
    this.state.players.set(client.sessionId, player);
    this.members.set(client.sessionId, {
      playerId: auth.playerId,
      exposed: exposedParts(auth.outfit),
      connected: true,
      moveBudget: 0,
      budgetAt: now,
      jumpedAt: 0,
      hopping: false,
      limits: createLimits(now),
    });
    activeRooms.set(auth.playerId, this);
    this.snow?.renameMaker(auth.playerId, auth.nickname);
    this.snow?.membersChanged();
    if (auth.code !== null) {
      addVillageMember(this.db, auth.code, auth.playerId, now);
      // 백업 전인 사람은 방에 들어와야 닉네임을 안다
      syncResident(this.db, auth.playerId);
    }
    if (auth.playerId === this.#home?.ownerId) {
      this.state.homeOwner = client.sessionId;
      this.setHomeOwnerName(auth.nickname);
    }
    if (this.state.catHere && auth.level >= AFFINITY_LEVELS.length)
      this.cat.greet(client.sessionId, now);
    this.presenceChanged();
  }

  override onDrop(client: VillageClient) {
    const member = this.members.get(client.sessionId);
    if (!member) return;
    // 유예 동안 씅질이가 묶여 있지 않게 독점·추격을 먼저 푼다
    member.connected = false;
    if (this.isHomeOwner(member)) this.state.homeOwner = '';
    this.cat.playerLeft(client.sessionId, this.now());
    const player = this.state.players.get(client.sessionId);
    if (player) this.setSeat(player, '');
    this.treats.stow(client.sessionId);
    this.presenceChanged();
    if (this.#event?.over) {
      this.removeMember(client.sessionId);
      return;
    }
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
      client.leave(this.#event?.over ? ROOM_CLOSE_EVENT_ENDED : ROOM_CLOSE_REPLACED);
      return;
    }
    member.connected = true;
    if (this.isHomeOwner(member)) this.state.homeOwner = client.sessionId;
    this.presenceChanged();
  }

  override onLeave(client: VillageClient) {
    this.removeMember(client.sessionId);
  }

  override onDispose() {
    this.#event?.dispose();
    this.snow?.dispose();
    if (this.#home) homeRooms.delete(this.#home.id);
    if (this.code !== null) {
      const rooms = villageRooms.get(this.code);
      rooms?.delete(this);
      if (rooms?.size === 0) villageRooms.delete(this.code);
    }
    if (this.#catTimer !== undefined) clearInterval(this.#catTimer);
    this.#catTimer = undefined;
    this.treats.dispose();
    if (this.#channel > 0) usedChannels.get(this.mapId)?.delete(this.#channel);
    for (const sessionId of [...this.members.keys()]) this.removeMember(sessionId);
  }

  /** 친구 마을은 DB의 판 수·반전 여부·집 자리로 되살린다. */
  private restoreVillage(code: string): void {
    const village = getVillage(this.db, code);
    if (!village) return;
    const shown = Math.min(village.plays, VILLAGE_DECORATIONS.length);
    for (const deco of VILLAGE_DECORATIONS.slice(0, shown)) this.state.decorations.push(deco.id);
    this.state.revealed = village.revealedAt !== null;
    for (const { playerId, house } of villageHouses(this.db, code))
      this.setResident(playerId, house);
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
      if (member.playerId === playerId) this.kick(sessionId, ROOM_CLOSE_REPLACED);
    }
  }

  /** 자리를 바로 정리하고 연결을 끊는다(재접속을 기다리는 자리 포함) */
  private kick(sessionId: string, closeCode: number): void {
    this.#reconnections.get(sessionId)?.reject(new Error('kicked'));
    this.removeMember(sessionId);
    this.clients.get(sessionId)?.leave(closeCode);
  }

  private removeMember(sessionId: string): void {
    const member = this.members.get(sessionId);
    if (!member) return;
    this.#reconnections.delete(sessionId);
    this.cat.playerLeft(sessionId, this.now());
    this.treats.stow(sessionId);
    this.members.delete(sessionId);
    if (this.state.homeOwner === sessionId) this.state.homeOwner = '';
    this.state.players.delete(sessionId);
    this.snow?.playerLeft(sessionId);
    this.updateHome();
    if (activeRooms.get(member.playerId) === this) activeRooms.delete(member.playerId);
    this.presenceChanged();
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
    /** 빈도 제한에 걸렸을 때(없으면 조용히 버린다) */
    limited?: (client: VillageClient, msg: Received<K>) => void,
  ): void {
    this.onMessage(type, (client: VillageClient, raw: unknown) => {
      const member = this.members.get(client.sessionId);
      const player = this.state.players.get(client.sessionId);
      if (!member || !player) return;
      if (type === 'chat' && this.kind !== 'friend') return;
      const parsed = clientMessageSchemas[type].safeParse(raw);
      if (!parsed.success) return;
      const now = this.now();
      if (!member.limits[type].take(now)) {
        limited?.(client, parsed.data as Received<K>);
        return;
      }
      fn(client, member, player, parsed.data as Received<K>, now);
    });
  }

  private move(
    client: VillageClient,
    member: Member,
    player: PlayerState,
    sent: Received<'move'>,
    now: number,
  ): void {
    if (player.frozen) {
      this.sendPosition(client.sessionId, player);
      return;
    }
    this.setSeat(player, '');
    const from = { x: player.x, z: player.z };
    const to = snapToState(sent);
    const ice = onIce(this.walkMap, from) || onIce(this.walkMap, to);
    // 달리는지는 클라이언트가 정한다. 늘 달릴 수 있는 속도까지 받아 준다
    const speed = walkSpeed(player.chased, player.roll > 0, ice, true) * MOVE_SPEED_SLACK;
    const elapsedSec = Math.max(0, now - member.budgetAt) / 1000;
    member.moveBudget = Math.min(speed * MOVE_BUDGET_SEC, member.moveBudget + speed * elapsedSec);
    member.budgetAt = now;

    const distance = Math.hypot(to.x - from.x, to.z - from.z);
    if (distance > member.moveBudget || !pathIsWalkable(this.walkMap, from, to)) {
      this.sendPosition(client.sessionId, player);
      return;
    }
    member.moveBudget -= distance;
    player.x = to.x;
    player.z = to.z;
    player.ry = sent.ry;
    this.snow?.moved(client.sessionId, player, distance);
  }

  private spawnPoint({ fromHome, fromMap }: JoinAuth): Vec2 & { ry: number } {
    const from = this.state.residents.get(fromHome ?? '');
    const house = from && MAPS.parkseung.houses[from.house];
    if (house) return { ...house.door, ry: house.rotY };
    const map = this.walkMap;
    // 이벤트가 끝나면 그 포털도 사라진다
    const gone = fromMap === EVENT_MAP && !isXmasOpen(this.now(), this.eventPeriod.endsAt);
    const arrival = fromMap && !gone && portalArrival(map, fromMap, Math.random);
    if (arrival) return { ...arrival, ...snapToState(arrival) };
    for (let i = 0; i < SPAWN_TRIES; i++) {
      const angle = Math.random() * Math.PI * 2;
      const r = Math.random() * SPAWN_SCATTER;
      const p = { x: map.spawn.x + Math.cos(angle) * r, z: map.spawn.z + Math.sin(angle) * r };
      // 마이룸은 가구로 막힌 구석에 갇힌 채 시작하지 않게 길도 본다
      if (this.#home ? findPath(map, p, map.spawn) : isWalkable(map, p))
        return { ...snapToState(p), ry: 0 };
    }
    return { x: map.spawn.x, z: map.spawn.z, ry: 0 };
  }
}

/** `defineServer({ rooms: { [VILLAGE_ROOM]: defineVillageRoom(db, guard) } })` */
export function defineVillageRoom(
  db: Db,
  guard: CodeGuard = { codeGuesses: new KeyedLimiter(CODE_GUESS_RULES), trustProxy: false },
  eventPeriod: EventPeriod = { endsAt: XMAS_ENDS_AT },
) {
  class BoundVillageRoom extends VillageRoom {
    protected override readonly db = db;
    protected override readonly eventPeriod = eventPeriod;

    // 매치메이킹 전에 불린다. 여기서 고친 options가 그대로 filterBy와 onCreate에 쓰인다.
    // 자리 예약에 실패하면 같은 options로 다시 불리므로 code는 마이룸에서도 지우지 않는다.
    static override async onAuth(
      _token: string,
      options: unknown,
      context: AuthContext,
    ): Promise<JoinAuth> {
      const headers = context.headers;
      const peer = headers.get(PEER_ADDRESS_HEADER) || undefined;
      const address = clientAddress((name) => headers.get(name), peer, guard.trustProxy);
      const auth = authorize(db, options, guard, eventPeriod, address);
      const raw = options as Record<string, unknown>;
      if (auth.code === null) delete raw.code;
      else raw.code = auth.code;
      if (auth.home === null) {
        delete raw.home;
        delete raw.homeOwnerId;
      } else {
        raw.home = auth.home.id;
        raw.homeOwnerId = auth.home.ownerId;
      }
      raw.place = auth.home?.id ?? auth.code ?? '';
      return auth;
    }
  }
  return defineRoom(BoundVillageRoom).filterBy(['kind', 'map', 'place']);
}
