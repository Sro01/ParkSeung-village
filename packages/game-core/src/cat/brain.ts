import {
  CHASE_SPEED_FACTOR,
  EXCLUSIVE_COOLDOWN_MS,
  EXCLUSIVE_MAX_MS,
  INTERACTIONS,
  PLAYER_WALK_SPEED,
  isExclusiveInteraction,
  isWalkable,
} from '@psv/shared';
import type {
  BodyPart,
  CatEventMessage as CatEvent,
  CatMood,
  CatStateName,
  ExclusiveInteractionId,
  InteractionId,
  MapDef,
  PropKind,
  Vec2,
} from '@psv/shared';
import { biteChance, pickBitePart } from '../biting';
import { dailyCatPlan } from '../catDay';
import type { CatDayPlan } from '../catDay';
import { chaseOutcome } from '../chase';
import type { ChaseState } from '../chase';
import { pickExclusiveWinner } from '../exclusive';
import { guestSpotByKey, guestSpots } from '../guestSpots';
import type { GuestSpot } from '../guestSpots';
import type { HomeMaps } from '../home';
import type { Layout } from '../homeCells';
import { findPath, nearestWalkable, segmentClear } from '../pathfinding';

export { CAT_STATE_NAMES } from '@psv/shared';
export type { CatStateName, CatEventMessage as CatEvent } from '@psv/shared';

export interface CatPlayerView {
  id: string;
  /** 몸이 있는 곳. 앉거나 누워 있으면 그 자리 */
  pos: Vec2;
  /** 앉거나 누워 있을 때만: 앉기 전에 서 있던(걸어서 닿는) 곳 */
  stand?: Vec2;
  level: number;
  exposed: BodyPart[];
}

/** 씅질이가 초대된 집. layout이나 occupied(사람이 앉은 SeatSpot.key)를 바꾸면 maps도 맞추고 homeChanged를 부른다 */
export interface GuestHome {
  layout: Layout;
  occupied: ReadonlySet<string>;
  readonly maps: HomeMaps;
}

export type ExclusiveKind = ExclusiveInteractionId;

/** react의 결과: 이벤트와, 그 주민의 상호작용을 씅질이가 받아들였는지(바쁨·물기·하악질이면 false) */
export interface ReactResult {
  events: CatEvent[];
  accepted: boolean;
}

/** 씅질이 행동 수치(거리 m, 속도 m/s, 시간 ms) */
export const CAT_TUNING = {
  walkSpeed: 1.6,
  runSpeed: 7,
  /** 추격 기본 속도: 감속된 주민보다 조금 느리다 */
  chaseSpeed: PLAYER_WALK_SPEED * CHASE_SPEED_FACTOR - 0.2,
  followSpeed: PLAYER_WALK_SPEED,
  /** 따라가는 대상이 이보다 멀어지면 우다다, caughtUpDist 안으로 들어오면 다시 기본 속도 */
  catchUpDist: 5,
  caughtUpDist: 1.5,
  /** 따라가거나 다가갈 때 대상과 남기는 거리 */
  stopDist: 0.9,
  /** 부른 주민이 이 안이면 걸어올 것 없이 곁에 있는 것으로 본다 */
  besideDist: 1.5,
  /** 부른 주민에게 닿아도 이만큼 멈춰 설 때까지 곁을 따라간다(걷는 사람 무릎에는 못 앉는다) */
  calledStillMs: 300,
  homeRadius: 12,
  wanderRadius: 10,
  demandRadius: 4,
  demandRollMs: 3_000,
  demandChance: { good: 0.08, normal: 0.12, grumpy: 0.18 },
  demandTimeoutMs: 12_000,
  demandCooldownMs: 180_000,
  demandGapMs: 20_000,
  /** 곁의 주민에게 가끔 먼저 다가와 비빈다(다리에 비비기가 열린 다음 단계부터) */
  rubVisitMinLevel: INTERACTIONS.rubLegs.minLevel + 1,
  rubVisitRadius: 8,
  rubVisitRollMs: 3_000,
  rubVisitChance: { good: 0.08, normal: 0.05, grumpy: 0.02 },
  rubVisitCooldownMs: 120_000,
  approachTimeoutMs: 20_000,
  approachRunDist: 8,
  greetExpireMs: 30_000,
  /** 북어를 드리거나 팡팡이 받아들여진 뒤 팡팡 결과(patResult)를 받는 시간 */
  patWindowMs: 8_000,
  hissChanceGrumpy: 0.4,
  zoomiesChance: { good: 0.3, normal: 0.16, grumpy: 0.06 },
  eatMs: INTERACTIONS.giveBugeo.durationMs,
  reactMs: INTERACTIONS.petHead.durationMs,
  biteMs: 800,
  hissMs: 1_200,
  rubMs: INTERACTIONS.rubLegs.durationMs,
  /** 비비는 상대가 시작한 자리에서 이만큼 벗어나면 비비기를 멈춘다 */
  rubLeaveDist: 0.5,
  /** 마중 나와 비비려면 상대가 이만큼 멈춰 있어야 한다 */
  rubStillMs: 500,
  /** 마중 나와 비비다 이만큼 피하면 포기하고 돌아간다 */
  rubGiveUpDodges: 3,
  /** 앉거나 누운 주민이 이만큼 움직이면 일어난 것으로 본다 */
  standUpDist: 0.1,
  /** 앉기 직전에 보낸 이동이 늦게 도착할 수 있어 이동안은 앉은 자리를 따라 옮긴다 */
  seatSettleMs: 500,
  repathDist: 1,
  repathMinMs: 300,
  maxDtMs: 1_000,
} as const;

type RestState = 'idle' | 'nap' | 'groom' | 'loaf' | 'lickNose' | 'bellyUp';
/** patrol: 집이 아닌 다른 자리로 산책, sniff: 근처 소품 옆에 가서 냄새 맡기 */
type FreeChoice = RestState | 'wander' | 'patrol' | 'sniff';
type FreeState = FreeChoice | 'goHome' | 'scratch';

interface FreeMode {
  state: FreeState;
  until: number;
  run: boolean;
  /** 산책·냄새 맡기로 걸어가는 곳. 도착하면 없어진다 */
  dest?: Vec2;
  /** 냄새 맡을 소품 자리(도착하면 이쪽을 본다) */
  sniffAt?: Vec2;
  /** 초대된 집에서 걸어가는 가구 자리 */
  spot?: GuestSpot;
}

// grumpy인 날은 혼자 있으려고 덜 돌아다니고 오래 눕고, 배를 보이지 않는다.
const FREE_WEIGHTS: Readonly<Record<CatMood, readonly (readonly [FreeChoice, number])[]>> = {
  good: [
    ['wander', 4],
    ['patrol', 1.2],
    ['sniff', 2],
    ['idle', 1],
    ['groom', 1],
    ['loaf', 1],
    ['nap', 0.5],
    ['lickNose', 1],
    ['bellyUp', 1],
  ],
  normal: [
    ['wander', 3],
    ['patrol', 1],
    ['sniff', 2],
    ['idle', 2],
    ['groom', 1.5],
    ['loaf', 1.5],
    ['nap', 1],
    ['lickNose', 1],
    ['bellyUp', 0.5],
  ],
  grumpy: [
    ['loaf', 3],
    ['nap', 2],
    ['groom', 2],
    ['idle', 2],
    ['wander', 1],
    ['patrol', 0.25],
    ['sniff', 0.5],
    ['lickNose', 1],
  ],
};

// 마이룸에 초대된 씅질이: 가구를 돌며 쉬는 모습이 자주 보이게 한다
const GUEST_WEIGHTS: readonly (readonly [RestState | 'patrol' | 'wander', number])[] = [
  ['patrol', 5],
  ['wander', 2],
  ['idle', 1],
  ['groom', 0.5],
  ['lickNose', 0.5],
];
const GUEST_REST: readonly (readonly [RestState, number])[] = [
  ['nap', 2],
  ['loaf', 2],
  ['groom', 1],
  ['bellyUp', 1],
];
// 숨숨집 안에서는 얼굴이 입구에 보이는 자세만
const INSIDE_REST: readonly (readonly [RestState, number])[] = [
  ['loaf', 2],
  ['nap', 1],
];
/** 앉은 사람의 옆자리가 비어 있을 때 거기로 먼저 갈 확률 */
const BESIDE_CHANCE = 0.75;
/** 가구 한 자리에 머무는 시간. 사람 옆이면 더 오래 */
const SPOT_STAY_MS: readonly [number, number] = [12_000, 25_000];
const BESIDE_STAY_MS: readonly [number, number] = [45_000, 90_000];
const SCRATCH_MS: readonly [number, number] = [4_000, 7_000];

const REST_MS: Readonly<Record<RestState, readonly [number, number]>> = {
  idle: [2_000, 4_000],
  groom: [3_000, 6_000],
  loaf: [5_000, 10_000],
  nap: [10_000, 20_000],
  // 클립(2초) 한 번에 교차 시간만 더한다
  lickNose: [2_300, 2_600],
  bellyUp: [5_000, 14_000],
};

const VARIANTS: ReadonlySet<FreeState> = new Set(['lickNose', 'bellyUp']);

/** 산책 간 자리를 집 대신 기준으로 삼는 시간 */
const PATROL_STAY_MS: readonly [number, number] = [20_000, 40_000];
const SNIFF_MS: readonly [number, number] = [2_000, 4_000];
const SNIFF_KINDS: ReadonlySet<PropKind> = new Set([
  'bench',
  'lamp',
  'tree',
  'pine',
  'flowerbed',
  'flowerbed_pink',
  'hedge',
  'planter_blue',
]);
/** 이만큼 안이면 산책·냄새 맡기 목적지에 닿은 것으로 본다 */
const ARRIVE_DIST = 0.5;

const WANDER_MAX_MS = 30_000;
/** 집으로 돌아가거나 다른 자리로 산책 가는 길의 상한 */
const TRAVEL_MAX_MS = 120_000;
const AFTER_ACTIVITY_IDLE_MS = 1_500;

type Activity =
  | { kind: 'free' }
  | {
      kind: 'approach';
      playerId: string;
      /** called = 상호작용하려고 부른 주민에게 */
      purpose: 'demand' | 'greet' | 'rub' | 'called';
      until: number;
      /** 닿으면 시작할 독점(called만) */
      exclusive: ExclusiveKind | null;
      /** 부른 주민 곁에 닿았다(called만) */
      arrived: boolean;
      /** 상대가 마지막으로 멈춰 선 자리와 시각 */
      still: { at: Vec2; since: number } | null;
      /** 비비는 중에 상대가 피한 횟수 */
      dodges: number;
    }
  | { kind: 'demand'; playerId: string; until: number }
  | { kind: 'chase'; chase: ChaseState; fed: boolean }
  | { kind: 'exclusive'; playerId: string; interaction: ExclusiveKind; startedAt: number };

interface Reaction {
  state: CatStateName;
  until: number;
  /** 있으면 이 주민이 떠나거나 from에서 벗어나는 순간 반응이 끝난다(비비기·무릎·배 위) */
  partner: {
    id: string;
    from: Vec2;
    /** 무릎·배에서 내려설 곳 */
    side: Vec2;
    settleUntil: number;
  } | null;
}

/** 앉거나 누운 주민 위에 올라가 있는 상태 */
const SEATED_STATES: ReadonlySet<CatStateName> = new Set(['lapSit', 'bellyNap']);
/** 주민 위치에 붙어 있는 상태(안기기·무릎·배 위) */
const ANCHORED_STATES: ReadonlySet<CatStateName> = new Set(['held', ...SEATED_STATES]);

const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.z - b.z);

/** 방마다 하나씩 도는 씅질이 상태 기계. facing은 +Z가 0·+X가 π/2인 라디안(three.js rotation.y). */
export class CatBrain {
  private readonly map: MapDef;
  private readonly rand: () => number;
  private readonly seatedMaxMs: number;
  private readonly guest: GuestHome | null;
  /** 초대된 집에서 지금 갈 수 있는 가구 자리 */
  private spots: readonly GuestSpot[] = [];
  /** 자리를 잡은 가구 자리와 떠날 시각. 있는 동안 _pos는 spot.at, _facing은 spot.ry 그대로다 */
  private perch: { spot: GuestSpot; until: number } | null = null;
  private plan: CatDayPlan;
  private _pos: Vec2;
  private _facing = 0;
  private _speed = 0;
  private activity: Activity = { kind: 'free' };
  private free: FreeMode = { state: 'idle', until: 0, run: false };
  /** 산책 간 자리: until까지 집 대신 이 자리 주변에서 지낸다 */
  private patrolStay: { at: Vec2; until: number } | null = null;
  private readonly sniffProps: readonly Vec2[];
  private reaction: Reaction | null = null;
  private path: Vec2[] = [];
  private pathGoal: Vec2 | null = null;
  private repathAt = 0;
  private running = false;
  private players = new Map<string, CatPlayerView>();
  private pending: CatEvent[] = [];
  private requests: { playerId: string; kind: ExclusiveKind }[] = [];
  private exclusiveCooldownUntil = 0;
  private demandGapUntil = 0;
  private readonly demandCooldown = new Map<string, number>();
  private readonly demandRollAt = new Map<string, number>();
  /** 비비러 갈지 다음에 정할 시각 */
  private readonly rubVisitAt = new Map<string, number>();
  private greets: { playerId: string; expiresAt: number }[] = [];
  /** 추격 밖에서 팡팡 결과를 받아 줄 주민 → 마감 시각(한 번 쓰면 닫힌다) */
  private readonly patWindows = new Map<string, number>();

  /**
   * seatedMaxMs: 한 주민이 무릎·배 위에 씅질이를 올려 둘 수 있는 최대 시간.
   * guest: 마이룸에 초대됐으면 그 집(map은 guest.maps.cat). 문 앞에서 시작해 늘 기분이 좋고,
   * 요구·물기·하악질 없이 가구 자리(guestSpots)를 돌며 쉰다
   */
  constructor(
    map: MapDef,
    dayKey: string,
    rand: () => number,
    seatedMaxMs = Infinity,
    guest: GuestHome | null = null,
  ) {
    this.map = map;
    this.rand = rand;
    this.seatedMaxMs = seatedMaxMs;
    this.guest = guest;
    if (guest) this.spots = guestSpots(guest.layout, guest.occupied);
    this.plan = this.planFor(dayKey);
    this._pos = guest ? { x: map.spawn.x, z: map.spawn.z } : this.homePos();
    this.sniffProps = map.props.filter((p) => SNIFF_KINDS.has(p.kind)).map((p) => p.at);
  }

  get state(): CatStateName {
    if (this.reaction) return this.reaction.state;
    const a = this.activity;
    switch (a.kind) {
      case 'free': {
        const f = this.free;
        if (f.state === 'patrol') return 'wander';
        // 냄새 맡기는 걸어가는 동안 걷기, 소품 앞에 서면 idle 클립
        if (f.state === 'sniff') return f.dest ? 'wander' : 'idle';
        return f.state;
      }
      case 'approach':
        // 곁에 닿았는데 상대가 아직 멈추지 않았으면 서서 기다린다
        return a.purpose === 'demand' || this._speed > 0 ? 'approach' : 'idle';
      case 'demand':
        return 'demand';
      case 'chase':
        return 'chase';
      case 'exclusive':
        return INTERACTIONS[a.interaction].catReaction;
    }
  }

  get pos(): Vec2 {
    return { x: this._pos.x, z: this._pos.z };
  }

  /** 자리를 잡은 가구 자리의 key. 없으면 '' */
  get spot(): string {
    return this.perch?.spot.key ?? '';
  }

  /** 화면에 그려지는 곳: 가구 자리를 잡았으면 그 자리(숨숨집은 집 안) */
  get place(): Vec2 {
    const { x, z } = this.perch?.spot.place ?? this._pos;
    return { x, z };
  }

  get facing(): number {
    return this._facing;
  }

  /** 지난 틱의 실제 이동 속도(m/s). 클립 timeScale·걷기/달리기 구분용 */
  get speed(): number {
    return this._speed;
  }

  get targetId(): string | null {
    const a = this.activity;
    switch (a.kind) {
      case 'free':
        return this.seatedWith();
      case 'chase':
        return a.chase.targetId;
      default:
        return a.playerId;
    }
  }

  get mood(): CatMood {
    return this.plan.mood;
  }

  /** 오늘 머무는 자리(map.catSpots 키) */
  get homeSpot(): string {
    return this.plan.homeSpot;
  }

  tick(dtMs: number, nowMs: number, players: readonly CatPlayerView[]): CatEvent[] {
    const events = this.flush([]);
    this.players = new Map(players.map((p) => [p.id, p]));
    for (const id of this.trackedIds()) {
      if (!this.players.has(id)) events.push(...this.release(id, nowMs));
    }
    this.resolveExclusive(nowMs, events);
    this.updateActivity(nowMs, events);
    this.updateReaction(nowMs);
    if (this.activity.kind === 'free' && !this.reaction) this.updateFree(nowMs);
    this.move(Math.min(Math.max(dtMs, 0), CAT_TUNING.maxDtMs) / 1000, nowMs, events);
    this.prune(nowMs);
    return events;
  }

  /** 요구 중인 대상이 무시했다고 서버가 판단하면 부른다. chaseStart는 다음에 이벤트를 돌려주는 호출이 먼저 낸다. */
  ignoreDemand(playerId: string, nowMs: number): void {
    const a = this.activity;
    if (a.kind === 'demand' && a.playerId === playerId) {
      this.startChase(playerId, nowMs, this.pending);
    }
  }

  receiveBugeo(fromId: string, nowMs: number): CatEvent[] {
    return this.flush(this.feed(fromId, nowMs));
  }

  patResult(playerId: string, taps: number, windowMs: number, nowMs: number): CatEvent[] {
    return this.flush(this.pats(playerId, taps, windowMs, nowMs));
  }

  /** 독점 요청은 모아 두었다가 다음 tick에서 한 명만 뽑는다. 독점·추격·쿨다운 중이면 버리고 false. */
  requestExclusive(playerId: string, kind: ExclusiveKind, nowMs: number): boolean {
    if (!this.canStartExclusive(nowMs) || this.calledByOther(playerId)) return false;
    // 같은 틱에 두 번 보내도 추첨 가중치가 두 배가 되지 않게 마지막 요청만 남긴다
    this.cancelRequest(playerId, nowMs);
    this.requests.push({ playerId, kind });
    return true;
  }

  /** 추첨을 기다리는 독점 요청을 거두고, 그 주민에게 가는 중이었으면 멈춘다 */
  cancelRequest(playerId: string, nowMs: number): void {
    this.requests = this.requests.filter((r) => r.playerId !== playerId);
    if (this.caller === playerId) this.toFree(nowMs);
  }

  /** 지금 불러서 가고 있는(또는 닿아서 기다리는) 주민 */
  get caller(): string | null {
    const a = this.activity;
    return a.kind === 'approach' && a.purpose === 'called' ? a.playerId : null;
  }

  /** 부른 주민 곁에 닿아 멈춰 섰는지 */
  get arrived(): boolean {
    return this.activity.kind === 'approach' && this.activity.arrived;
  }

  get chasing(): boolean {
    return this.activity.kind === 'chase';
  }

  /** 상호작용하려고 부른다. 다른 주민에게 매여 있거나 먼저 부른 주민에게 가는 중이면 false */
  call(playerId: string, nowMs: number): boolean {
    if (this.busy() || this.calledByOther(playerId) || !this.players.has(playerId)) return false;
    this.cancelRequest(playerId, nowMs);
    this.cancelSoft(nowMs);
    this.startApproach(playerId, 'called', nowMs);
    return true;
  }

  private calledByOther(playerId: string): boolean {
    return this.caller !== null && this.caller !== playerId;
  }

  endExclusive(playerId: string, nowMs: number): CatEvent[] {
    const a = this.activity;
    if (a.kind !== 'exclusive' || a.playerId !== playerId) return this.flush([]);
    this.endExclusiveNow(nowMs);
    return this.flush([{ type: 'exclusiveEnd', playerId, reason: 'ended' }]);
  }

  /** 그 주민이 일어났다: 무릎이나 배 위에 있었으면 곁으로 내려선다 */
  standUp(playerId: string, nowMs: number): void {
    if (this.seatedWith() !== playerId) return;
    this.dropReaction();
    this.toFree(nowMs);
  }

  playerLeft(playerId: string, nowMs: number): CatEvent[] {
    this.players.delete(playerId);
    return this.flush(this.release(playerId, nowMs));
  }

  /** 날짜가 바뀌면 기분·자리만 새 계획으로 바꾼다. 진행 중인 추격·독점은 그대로. */
  setDay(dayKey: string): void {
    this.plan = this.planFor(dayKey);
    if (this.activity.kind === 'free') {
      this.free = { state: 'idle', until: 0, run: false };
      this.patrolStay = null;
      this.path = [];
    }
  }

  /** 주민이 만지는 순간: 기분·노출 부위로 물기·하악질을 판정하고, 아니면 쓰다듬기 반응 */
  touch(playerId: string, nowMs: number): CatEvent[] {
    if (this.busy()) return this.flush([]);
    return this.flush(this.touchAs('reactPet', CAT_TUNING.reactMs, playerId, nowMs));
  }

  /**
   * 상호작용 정의(INTERACTIONS[kind])대로 씅질이 상태에 반영한다. 독점 id는 요청 접수 여부가 accepted다.
   * 팡팡에 반응하는 상호작용(catReaction 'reactPat')이 받아들여지면 그 주민의 팡팡 결과 창이 열린다.
   */
  react(kind: InteractionId, playerId: string, nowMs: number): ReactResult {
    const def = INTERACTIONS[kind];
    if (def.needsItem === 'bugeo') {
      const accepted = this.activity.kind !== 'exclusive' && this.seatedWith() === null;
      return { events: this.receiveBugeo(playerId, nowMs), accepted };
    }
    if (isExclusiveInteraction(kind)) {
      const accepted = this.requestExclusive(playerId, kind, nowMs);
      return { events: this.flush([]), accepted };
    }
    // 이미 앉힌 주민은 무릎과 낮잠을 바로 바꿀 수 있다
    const seat =
      SEATED_STATES.has(def.catReaction) && this.seatedWith() === playerId ? this.reaction : null;
    if (this.busy() && !seat) return { events: this.flush([]), accepted: false };
    if (def.touches) {
      const events = this.touchAs(def.catReaction, def.durationMs, playerId, nowMs);
      const accepted = events.length === 0;
      if (accepted && def.catReaction === 'reactPat') this.openPatWindow(playerId, nowMs);
      return { events: this.flush(events), accepted };
    }
    if (SEATED_STATES.has(def.catReaction)) {
      if (!this.players.has(playerId)) return { events: this.flush([]), accepted: false };
      this.cancelSoft(nowMs);
      // 자세만 바꾸면 처음 앉힌 때 정한 끝 시각을 이어 쓴다
      const ms = seat ? seat.until - nowMs : Math.min(def.durationMs, this.seatedMaxMs);
      this.setReaction(def.catReaction, ms, playerId, nowMs);
      return { events: this.flush([]), accepted: true };
    }
    this.setReaction(def.catReaction, def.durationMs, playerId, nowMs);
    return { events: this.flush([]), accepted: true };
  }

  /** 집사 마중: 한가해지면 그 주민에게 다가가 meow를 낸다. */
  greet(playerId: string, nowMs: number): void {
    if (this.greets.some((g) => g.playerId === playerId)) return;
    this.greets.push({ playerId, expiresAt: nowMs + CAT_TUNING.greetExpireMs });
  }

  /** ignoreDemand가 미뤄 둔 이벤트를 이번에 돌려줄 이벤트 앞에 붙여 발생 순서를 지킨다 */
  private flush(events: CatEvent[]): CatEvent[] {
    if (this.pending.length === 0) return events;
    const out = [...this.pending, ...events];
    this.pending = [];
    return out;
  }

  private feed(fromId: string, nowMs: number): CatEvent[] {
    const a = this.activity;
    if (a.kind === 'exclusive' || this.seatedWith() !== null) return [];
    this.openPatWindow(fromId, nowMs);
    if (a.kind === 'chase') {
      if (a.chase.targetId === fromId) {
        a.fed = true;
        this.setReaction('eat', CAT_TUNING.eatMs, null, nowMs);
        return [];
      }
      const outcome = chaseOutcome(a.chase, nowMs, { type: 'otherGaveBugeo' });
      if (outcome === 'continue') return [];
      const target = a.chase.targetId;
      this.endChase(nowMs);
      this.setReaction('eat', CAT_TUNING.eatMs, null, nowMs);
      return [{ type: 'chaseEnd', playerId: target, reason: outcome }];
    }
    this.cancelSoft(nowMs);
    this.setReaction('eat', CAT_TUNING.eatMs, null, nowMs);
    return [];
  }

  private pats(playerId: string, taps: number, windowMs: number, nowMs: number): CatEvent[] {
    const a = this.activity;
    if (a.kind === 'exclusive' || this.seatedWith() !== null) return [];
    if (a.kind === 'chase') {
      // 북어를 먼저 드려야 팡팡이 통한다
      if (a.chase.targetId !== playerId || !a.fed) return [];
      const outcome = chaseOutcome(a.chase, nowMs, { type: 'selfAppease', taps, windowMs });
      if (outcome === 'continue') return [];
      this.endChase(nowMs);
      if (outcome === 'released') this.setReaction('reactPat', CAT_TUNING.reactMs, null, nowMs);
      return [{ type: 'chaseEnd', playerId, reason: outcome }];
    }
    // 북어를 드리거나 팡팡한 직후의 그 주민만: 아무나 멀리서 보내 씅질이를 붙잡아 두지 못하게
    const until = this.patWindows.get(playerId);
    if (until === undefined || nowMs > until) return [];
    this.patWindows.delete(playerId);
    this.setReaction('reactPat', CAT_TUNING.reactMs, null, nowMs);
    return [];
  }

  private openPatWindow(playerId: string, nowMs: number): void {
    this.patWindows.set(playerId, nowMs + CAT_TUNING.patWindowMs);
  }

  /** 초대된 집의 배치나 앉은 사람이 바뀐 뒤: 없어진 자리에서 내려오고, 걷던 길은 새로 정한다 */
  homeChanged(nowMs: number): void {
    if (!this.guest) return;
    const { layout, occupied } = this.guest;
    this.spots = guestSpots(layout, occupied);
    if (this.perch) this.keepSpot(this.perch, nowMs);
    this.path = [];
    this.pathGoal = null;
    this.repathAt = 0;
    if (this.perch) return;
    if (this.walking()) this.free = { state: 'idle', until: 0, run: false };
    if (ANCHORED_STATES.has(this.state)) return;
    this._pos = nearestWalkable(this.map, this._pos) ?? this._pos;
    this.leaveDeadEnd();
  }

  /** 가구 자리에서 일어난다. 다음에 할 일은 곧바로 새로 고른다 */
  leaveSpot(): void {
    if (!this.perch) return;
    this.perch = null;
    this.free = { state: 'idle', until: 0, run: false };
  }

  /** 자리가 그대로면 머문다(앉은 사람에 둘러싸여 나갈 길이 없어도). 사람이 곁에 앉으면 더 머문다 */
  private keepSpot({ spot, until }: { spot: GuestSpot; until: number }, nowMs: number): void {
    const now =
      this.spots.find((s) => s.key === spot.key) ??
      (this.guest && guestSpotByKey(this.guest.layout, spot.key));
    if (!now || dist(now.at, spot.at) > 1e-6 || Math.abs(now.ry - spot.ry) > 1e-6) {
      this.leaveSpot();
      return;
    }
    const joined = now.beside && !spot.beside;
    this.perch = {
      spot: now,
      until: joined ? Math.max(until, nowMs + this.between(BESIDE_STAY_MS)) : until,
    };
  }

  /** 나갈 길 없는 구석에 남았으면 시작 자리로 옮긴다 */
  private leaveDeadEnd(): void {
    const { spawn } = this.map;
    if (findPath(this.map, this._pos, spawn)) return;
    this._pos = nearestWalkable(this.map, spawn) ?? this.homePos();
  }

  private planFor(dayKey: string): CatDayPlan {
    return this.guest ? { mood: 'good', homeSpot: 'middle' } : dailyCatPlan(dayKey, this.map);
  }

  private homePos(): Vec2 {
    const spot = this.map.catSpots[this.plan.homeSpot] ?? this.map.spawn;
    return nearestWalkable(this.map, spot) ?? { x: spot.x, z: spot.z };
  }

  private busy(): boolean {
    return (
      this.activity.kind === 'chase' ||
      this.activity.kind === 'exclusive' ||
      this.seatedWith() !== null
    );
  }

  /** 지금 씅질이를 무릎이나 배에 올린 주민 */
  private seatedWith(): string | null {
    const r = this.reaction;
    return r && SEATED_STATES.has(r.state) ? (r.partner?.id ?? null) : null;
  }

  /** 시간이 다 됐거나 상대가 자리를 뜨면 반응을 끝낸다 */
  private updateReaction(nowMs: number): void {
    const r = this.reaction;
    if (!r) return;
    const seated = this.seatedWith() !== null;
    const left = this.partnerLeft(r, seated, nowMs);
    if (nowMs < r.until && !left) return;
    this.dropReaction();
    if (seated) {
      this.toFree(nowMs);
      if (left || !r.partner) return;
      // 주민이 그대로 있으면 몸이 겹친 자리라, 쉬거나 곧장 비비러 붙지 않고 먼저 걸어 나간다
      this.rubVisitAt.set(r.partner.id, nowMs + CAT_TUNING.rubVisitCooldownMs);
      this.startWander(this._pos, nowMs);
    } else if (r.state === 'rub') this.endVisitRub(left, nowMs);
  }

  /** 반응을 끝낸다. 무릎·배 위였으면 주민 곁으로 내려선다 */
  private dropReaction(): void {
    const r = this.reaction;
    if (r?.partner && SEATED_STATES.has(r.state)) this._pos = { ...r.partner.side };
    this.reaction = null;
  }

  /** 마중 나온 비비기의 끝: 상대가 피했으면 다시 따라가고, 끝까지 비볐으면 마무리한다 */
  private endVisitRub(dodged: boolean, nowMs: number): void {
    const a = this.activity;
    if (a.kind !== 'approach') return;
    // 끝나자마자 또 비비러 오거나 북어를 요구하며 붙지 않게 한다
    this.rubVisitAt.set(a.playerId, nowMs + CAT_TUNING.rubVisitCooldownMs);
    this.demandGapUntil = nowMs + CAT_TUNING.demandGapMs;
    if (dodged) {
      a.dodges++;
      a.until = nowMs + CAT_TUNING.approachTimeoutMs;
      if (a.dodges >= CAT_TUNING.rubGiveUpDodges) this.toFree(nowMs);
    } else this.toFree(nowMs);
  }

  private partnerLeft({ partner }: Reaction, seated: boolean, nowMs: number): boolean {
    if (!partner) return false;
    const p = this.players.get(partner.id);
    if (!p) return true;
    if (seated && nowMs < partner.settleUntil) {
      partner.from = { x: p.pos.x, z: p.pos.z };
      partner.side = this.sideOf(p);
      return false;
    }
    const leash = seated ? CAT_TUNING.standUpDist : CAT_TUNING.rubLeaveDist;
    return dist(p.pos, partner.from) > leash;
  }

  private canStartExclusive(nowMs: number): boolean {
    return !this.busy() && nowMs >= this.exclusiveCooldownUntil;
  }

  private trackedIds(): Set<string> {
    const ids = new Set<string>();
    const target = this.targetId;
    if (target !== null) ids.add(target);
    for (const g of this.greets) ids.add(g.playerId);
    for (const r of this.requests) ids.add(r.playerId);
    return ids;
  }

  private release(playerId: string, nowMs: number): CatEvent[] {
    this.requests = this.requests.filter((r) => r.playerId !== playerId);
    this.greets = this.greets.filter((g) => g.playerId !== playerId);
    this.demandRollAt.delete(playerId);
    this.patWindows.delete(playerId);
    if (this.reaction?.partner?.id === playerId) this.dropReaction();
    const a = this.activity;
    if (a.kind === 'chase' && a.chase.targetId === playerId) {
      this.endChase(nowMs);
      return [{ type: 'chaseEnd', playerId, reason: 'left' }];
    }
    if (a.kind === 'exclusive' && a.playerId === playerId) {
      this.endExclusiveNow(nowMs);
      return [{ type: 'exclusiveEnd', playerId, reason: 'left' }];
    }
    if ((a.kind === 'approach' || a.kind === 'demand') && a.playerId === playerId) {
      this.cancelSoft(nowMs);
    }
    return [];
  }

  private toFree(nowMs: number): void {
    this.activity = { kind: 'free' };
    this.free = { state: 'idle', until: nowMs + AFTER_ACTIVITY_IDLE_MS, run: false };
    // 다른 활동이 끼어들면 산책은 버리고 집 쪽으로 돌아간다
    this.patrolStay = null;
    this.path = [];
    this.pathGoal = null;
    this.running = false;
  }

  /** 다가가기·요구·기다리기를 추격 없이 접는다. 요구였으면 그 주민에게 쿨다운을 건다. */
  private cancelSoft(nowMs: number): void {
    const a = this.activity;
    if (a.kind !== 'approach' && a.kind !== 'demand') return;
    if (a.kind === 'demand' || (a.kind === 'approach' && a.purpose === 'demand')) {
      this.demandCooldown.set(a.playerId, nowMs + CAT_TUNING.demandCooldownMs);
      this.demandGapUntil = nowMs + CAT_TUNING.demandGapMs;
    }
    this.toFree(nowMs);
  }

  private startChase(playerId: string, nowMs: number, out: CatEvent[]): void {
    this.reaction = null;
    this.activity = { kind: 'chase', chase: { targetId: playerId, startedAt: nowMs }, fed: false };
    this.path = [];
    this.pathGoal = null;
    this.running = false;
    out.push({ type: 'chaseStart', playerId });
  }

  private endChase(nowMs: number): void {
    const a = this.activity;
    if (a.kind !== 'chase') return;
    this.demandCooldown.set(a.chase.targetId, nowMs + CAT_TUNING.demandCooldownMs);
    this.demandGapUntil = nowMs + CAT_TUNING.demandGapMs;
    this.toFree(nowMs);
  }

  private endExclusiveNow(nowMs: number): void {
    const a = this.activity;
    if (a.kind !== 'exclusive') return;
    this._pos = nearestWalkable(this.map, this._pos) ?? this.homePos();
    this.exclusiveCooldownUntil = nowMs + EXCLUSIVE_COOLDOWN_MS;
    this.toFree(nowMs);
  }

  private setReaction(
    state: CatStateName,
    ms: number,
    playerId: string | null,
    nowMs: number,
  ): void {
    // 몸이 닿아 있는 반응만 상대에게 묶는다. 나머지는 상대가 떠나도 하던 동작을 마친다
    const p =
      playerId !== null && (state === 'rub' || SEATED_STATES.has(state))
        ? this.players.get(playerId)
        : undefined;
    // 가구 위에서는 그대로 받고, 숨숨집·스크래처에서는 나와서 받는다. 무릎·배에 오르면 자리를 뜬다
    if (this.perch?.spot.act !== 'rest' || SEATED_STATES.has(state)) this.leaveSpot();
    this.reaction = {
      state,
      until: nowMs + ms,
      partner: p
        ? {
            id: p.id,
            from: { x: p.pos.x, z: p.pos.z },
            side: this.sideOf(p),
            settleUntil: nowMs + CAT_TUNING.seatSettleMs,
          }
        : null,
    };
    this.path = [];
  }

  private touchAs(state: CatStateName, ms: number, playerId: string, nowMs: number): CatEvent[] {
    const exposed = this.players.get(playerId)?.exposed ?? [];
    const chance = this.guest ? 0 : biteChance(this.plan.mood, exposed);
    if (chance > 0 && this.rand() < chance) {
      const part = pickBitePart(exposed, this.rand);
      if (part) {
        this.setReaction('bite', CAT_TUNING.biteMs, null, nowMs);
        return [{ type: 'bite', playerId, part }];
      }
    }
    if (this.plan.mood === 'grumpy' && this.rand() < CAT_TUNING.hissChanceGrumpy) {
      this.setReaction('hiss', CAT_TUNING.hissMs, null, nowMs);
      return [{ type: 'hiss', playerId }];
    }
    this.setReaction(state, ms, playerId, nowMs);
    return [];
  }

  private resolveExclusive(nowMs: number, events: CatEvent[]): void {
    if (this.requests.length === 0) return;
    const requests = this.requests;
    this.requests = [];
    if (!this.canStartExclusive(nowMs)) return;
    const entries = requests.flatMap((r) => {
      const p = this.players.get(r.playerId);
      return p ? [{ playerId: r.playerId, level: p.level }] : [];
    });
    const winner = pickExclusiveWinner(entries, this.rand);
    const req = requests.find((r) => r.playerId === winner);
    const p = winner === null ? undefined : this.players.get(winner);
    if (!p || !req) return;
    this.cancelSoft(nowMs);
    if (this.beside(p.pos)) this.startExclusive(p.id, req.kind, nowMs, events);
    else this.startApproach(p.id, 'called', nowMs, req.kind);
  }

  private startExclusive(
    playerId: string,
    interaction: ExclusiveKind,
    nowMs: number,
    events: CatEvent[],
  ): void {
    this.leaveSpot();
    this.reaction = null;
    this.activity = { kind: 'exclusive', playerId, interaction, startedAt: nowMs };
    this.path = [];
    this.pathGoal = null;
    this.running = false;
    events.push({ type: 'exclusiveStart', playerId, interaction });
  }

  /** 걸어갈 것 없이 바로 어울릴 수 있을 만큼 가까운지. 보이는 곳과 실제 위치 가운데 가까운 쪽으로 잰다 */
  beside(at: Vec2): boolean {
    return Math.min(dist(at, this._pos), dist(at, this.place)) <= CAT_TUNING.besideDist;
  }

  private updateActivity(nowMs: number, events: CatEvent[]): void {
    const a = this.activity;
    switch (a.kind) {
      case 'exclusive':
        if (nowMs - a.startedAt >= EXCLUSIVE_MAX_MS) {
          this.endExclusiveNow(nowMs);
          events.push({ type: 'exclusiveEnd', playerId: a.playerId, reason: 'timeout' });
        }
        return;
      case 'chase':
        if (chaseOutcome(a.chase, nowMs, { type: 'tick' }) === 'gaveUp') {
          this.endChase(nowMs);
          events.push({ type: 'chaseEnd', playerId: a.chase.targetId, reason: 'gaveUp' });
        }
        return;
      case 'demand':
        if (nowMs >= a.until) this.startChase(a.playerId, nowMs, events);
        return;
      case 'approach':
        if (nowMs >= a.until && !this.reaction) this.cancelSoft(nowMs);
        return;
      case 'free':
        return;
    }
  }

  private updateFree(nowMs: number): void {
    this.greets = this.greets.filter((g) => g.expiresAt > nowMs);
    const greet = this.greets.find((g) => this.players.has(g.playerId));
    if (greet) {
      this.greets = this.greets.filter((g) => g !== greet);
      this.startApproach(greet.playerId, 'greet', nowMs);
      return;
    }
    for (const p of this.players.values()) {
      // 집에서 앉아 있는 사람에게는 비비러 가는 대신 옆자리로 가고, 옆에 자리 잡았으면 떠나지 않는다
      if (this.guest && (p.stand || this.perch?.spot.beside)) continue;
      if (
        p.level < CAT_TUNING.rubVisitMinLevel ||
        dist(p.pos, this._pos) > CAT_TUNING.rubVisitRadius ||
        nowMs < (this.rubVisitAt.get(p.id) ?? 0)
      )
        continue;
      const goes = this.rand() < CAT_TUNING.rubVisitChance[this.plan.mood];
      const waitMs = goes ? CAT_TUNING.rubVisitCooldownMs : CAT_TUNING.rubVisitRollMs;
      this.rubVisitAt.set(p.id, nowMs + waitMs);
      if (goes) {
        this.startApproach(p.id, 'rub', nowMs);
        return;
      }
    }
    if (!this.guest && this.free.state !== 'nap' && nowMs >= this.demandGapUntil) {
      for (const p of this.players.values()) {
        if (dist(p.pos, this._pos) > CAT_TUNING.demandRadius) continue;
        if (nowMs < (this.demandCooldown.get(p.id) ?? 0)) continue;
        if (nowMs < (this.demandRollAt.get(p.id) ?? 0)) continue;
        this.demandRollAt.set(p.id, nowMs + CAT_TUNING.demandRollMs);
        if (this.rand() < CAT_TUNING.demandChance[this.plan.mood]) {
          this.startApproach(p.id, 'demand', nowMs);
          return;
        }
      }
    }
    if (this.free.dest && this.path.length === 0) this.arriveFree(nowMs);
    if (
      nowMs >= this.free.until ||
      (this.walking() ? this.path.length === 0 : !this.perch && !this.onFloor(this._pos))
    ) {
      this.chooseFree(nowMs);
    }
  }

  /** 초대된 집에서는 가구 위가 아닌 바닥인지. 마을은 다닐 수 있는 칸이 모두 바닥이다 */
  private onFloor(p: Vec2): boolean {
    return isWalkable(this.guest?.maps.walk ?? this.map, p);
  }

  private walking(): boolean {
    const s = this.free.state;
    return s === 'wander' || s === 'goHome' || this.free.dest !== undefined;
  }

  /** 산책 자리에 닿으면 그 자리를 기준점으로, 소품 옆에 닿으면 그쪽을 보고 선다. 길이 끊겨 못 닿았으면 그대로 접힌다 */
  private arriveFree(nowMs: number): void {
    const { state, dest, sniffAt, spot } = this.free;
    if (!dest || dist(this._pos, dest) > ARRIVE_DIST) return;
    if (spot) {
      this._pos = { x: spot.at.x, z: spot.at.z };
      this._facing = spot.ry;
      const stay = spot.beside ? BESIDE_STAY_MS : SPOT_STAY_MS;
      this.useSpot(spot, nowMs + this.between(stay), nowMs);
      return;
    }
    if (state === 'patrol') {
      this.patrolStay = { at: dest, until: nowMs + this.between(PATROL_STAY_MS) };
      return;
    }
    if (sniffAt) this._facing = Math.atan2(sniffAt.x - this._pos.x, sniffAt.z - this._pos.z);
    this.free = { state: 'sniff', until: nowMs + this.between(SNIFF_MS), run: false };
  }

  private between([lo, hi]: readonly [number, number]): number {
    return lo + (hi - lo) * this.rand();
  }

  private startApproach(
    playerId: string,
    purpose: Extract<Activity, { kind: 'approach' }>['purpose'],
    nowMs: number,
    exclusive: ExclusiveKind | null = null,
  ): void {
    this.leaveSpot();
    // 가구에 갇힌 자리에서 부르면 걸어 나갈 길이 없다
    if (purpose === 'called' && this.guest) this.leaveDeadEnd();
    this.activity = {
      kind: 'approach',
      playerId,
      purpose,
      until: nowMs + CAT_TUNING.approachTimeoutMs,
      exclusive,
      arrived: false,
      still: null,
      dodges: 0,
    };
    this.path = [];
    this.pathGoal = null;
    // 앞서 가던 길의 간격 제한에 걸려 멈칫하지 않게 한다
    this.repathAt = 0;
    this.running = false;
  }

  /** 자리에 머물며 자세를 하나 고른다. 스크래처는 한 번 긁고 떠난다 */
  private useSpot(spot: GuestSpot, until: number, nowMs: number): void {
    if (spot.act === 'scratch') {
      const end = nowMs + this.between(SCRATCH_MS);
      this.perch = { spot, until: end };
      this.free = { state: 'scratch', until: end, run: false };
      return;
    }
    this.perch = { spot, until };
    const picked = this.pickWeighted(spot.act === 'inside' ? INSIDE_REST : GUEST_REST);
    const rest = VARIANTS.has(picked) && picked === this.free.state ? 'loaf' : picked;
    this.free = { state: rest, until: nowMs + this.between(REST_MS[rest]), run: false };
  }

  /** 초대된 집에서 다음에 할 일. 가구 위에서는 자리를 잡았을 때만 멈춘다 */
  private chooseGuest(nowMs: number): void {
    const here = this.perch;
    if (here && nowMs < here.until) {
      this.useSpot(here.spot, here.until, nowMs);
      return;
    }
    this.path = [];
    this.pathGoal = null;
    if (!here) this.leaveDeadEnd();
    const others = this.spots.filter((s) => s.key !== here?.spot.key);
    const beside = others.filter((s) => s.beside);
    if (!here?.spot.beside && beside.length > 0 && this.rand() < BESIDE_CHANCE) {
      if (this.goToSpot(beside, nowMs)) return;
    }
    const picked = this.pickWeighted(GUEST_WEIGHTS);
    if (picked === 'patrol' && this.goToSpot(others, nowMs)) return;
    const resting = picked !== 'patrol' && picked !== 'wander';
    if (resting && !here && this.onFloor(this._pos)) {
      const rest = VARIANTS.has(picked) && picked === this.free.state ? 'idle' : picked;
      this.free = { state: rest, until: nowMs + this.between(REST_MS[rest]), run: false };
      return;
    }
    if (this.startWander(this.homePos(), nowMs)) return;
    // 갈 곳을 못 찾았다: 자리에서는 더 머물고, 가구 위였으면 가까운 바닥으로 내려온다
    if (here) {
      this.useSpot(here.spot, nowMs + this.between(SPOT_STAY_MS), nowMs);
      return;
    }
    const floor = nearestWalkable(this.guest?.maps.walk ?? this.map, this._pos);
    const down = floor && !this.onFloor(this._pos) ? findPath(this.map, this._pos, floor) : null;
    this.path = down ?? [];
    this.free = down
      ? { state: 'wander', until: nowMs + WANDER_MAX_MS, run: false }
      : { state: 'idle', until: nowMs + REST_MS.idle[0], run: false };
  }

  private goToSpot(spots: readonly GuestSpot[], nowMs: number): boolean {
    const spot = spots[Math.floor(this.rand() * spots.length)];
    const path = spot && findPath(this.map, this._pos, spot.at);
    if (!spot || !path) return false;
    this.leaveSpot();
    this.path = path;
    const until = nowMs + TRAVEL_MAX_MS;
    this.free = { state: 'patrol', until, run: false, dest: spot.at, spot };
    return true;
  }

  private chooseFree(nowMs: number): void {
    if (this.guest) {
      this.chooseGuest(nowMs);
      return;
    }
    if (this.patrolStay && nowMs >= this.patrolStay.until) this.patrolStay = null;
    const base = this.patrolStay?.at ?? this.homePos();
    this.path = [];
    this.pathGoal = null;
    if (dist(this._pos, base) > CAT_TUNING.homeRadius) {
      const path = findPath(this.map, this._pos, base);
      if (path) {
        this.path = path;
        this.free = { state: 'goHome', until: nowMs + TRAVEL_MAX_MS, run: false };
        return;
      }
    }
    const picked = this.pickWeighted(FREE_WEIGHTS[this.plan.mood]);
    // 대기 변주가 연달아 뽑히면 클라이언트에선 상태가 그대로라 한 번만 재생되고 길게 늘어진다
    const next = VARIANTS.has(picked) && picked === this.free.state ? 'idle' : picked;
    // 산책 간 자리에서는 또 산책을 떠나지 않고 그 주변을 걷는다
    if (next === 'patrol' && !this.patrolStay && this.startPatrol(nowMs)) return;
    if (next === 'sniff' && this.startSniff(base, nowMs)) return;
    if (next === 'wander' || next === 'patrol' || next === 'sniff') {
      if (this.startWander(base, nowMs)) return;
      this.free = { state: 'idle', until: nowMs + REST_MS.idle[0], run: false };
      return;
    }
    this.free = { state: next, until: nowMs + this.between(REST_MS[next]), run: false };
  }

  /** 기준점 wanderRadius 안의 한 곳으로 걷거나 우다다 */
  private startWander(base: Vec2, nowMs: number): boolean {
    const target = this.pickWanderTarget(base);
    const path = target ? findPath(this.map, this._pos, target) : null;
    if (!path) return false;
    this.leaveSpot();
    this.path = path;
    const run = this.rand() < CAT_TUNING.zoomiesChance[this.plan.mood];
    this.free = { state: 'wander', until: nowMs + WANDER_MAX_MS, run };
    return true;
  }

  /** 집에서 homeRadius 넘게 떨어진 다른 자리 하나로 길을 찾아 떠난다 */
  private startPatrol(nowMs: number): boolean {
    const home = this.homePos();
    const spots = Object.values(this.map.catSpots).filter(
      (s) => dist(s, home) > CAT_TUNING.homeRadius,
    );
    const spot = this.avoidsPeople()
      ? this.farthestFromPlayers(spots)
      : spots[Math.floor(this.rand() * spots.length)];
    const dest = spot && nearestWalkable(this.map, spot);
    const path = dest && findPath(this.map, this._pos, dest);
    if (!dest || !path) return false;
    this.path = path;
    this.free = { state: 'patrol', until: nowMs + TRAVEL_MAX_MS, run: false, dest };
    return true;
  }

  /** 기준점 wanderRadius 안의 소품 하나 옆 통행 칸으로 간다 */
  private startSniff(base: Vec2, nowMs: number): boolean {
    const near = this.sniffProps.filter((p) => dist(p, base) <= CAT_TUNING.wanderRadius);
    const prop = near[Math.floor(this.rand() * near.length)];
    const dest = prop && nearestWalkable(this.map, prop);
    const path = dest && findPath(this.map, this._pos, dest);
    if (!prop || !dest || !path) return false;
    this.path = path;
    this.free = { state: 'sniff', until: nowMs + WANDER_MAX_MS, run: false, dest, sniffAt: prop };
    return true;
  }

  private avoidsPeople(): boolean {
    return this.plan.mood === 'grumpy' && this.players.size > 0;
  }

  private farthestFromPlayers(candidates: readonly Vec2[]): Vec2 | null {
    let best: Vec2 | null = null;
    let bestD = -1;
    for (const c of candidates) {
      let nearest = Infinity;
      for (const p of this.players.values()) nearest = Math.min(nearest, dist(c, p.pos));
      if (nearest > bestD) {
        bestD = nearest;
        best = c;
      }
    }
    return best;
  }

  private pickWeighted<T>(table: readonly (readonly [T, number])[]): T {
    let total = 0;
    for (const [, w] of table) total += w;
    let r = this.rand() * total;
    for (const [v, w] of table) {
      if (r < w) return v;
      r -= w;
    }
    const last = table[table.length - 1];
    if (!last) throw new Error('빈 가중치 표');
    return last[0];
  }

  private pickWanderTarget(base: Vec2): Vec2 | null {
    const grumpy = this.plan.mood === 'grumpy';
    const candidates: Vec2[] = [];
    for (let i = 0; i < 6; i++) {
      const angle = this.rand() * 2 * Math.PI;
      const r = 1.5 + this.rand() * (CAT_TUNING.wanderRadius - 1.5);
      const p = { x: base.x + Math.sin(angle) * r, z: base.z + Math.cos(angle) * r };
      if (this.onFloor(p)) candidates.push(p);
      if (!grumpy && candidates.length > 0) break;
    }
    // 기분 나쁜 날은 사람에게서 가장 먼 쪽으로 간다
    return this.avoidsPeople() ? this.farthestFromPlayers(candidates) : (candidates[0] ?? null);
  }

  private move(dt: number, nowMs: number, events: CatEvent[]): void {
    const before = this._pos;
    this.step(dt, nowMs, events);
    if (!ANCHORED_STATES.has(this.state) && !isWalkable(this.map, this._pos)) {
      this._pos = nearestWalkable(this.map, this._pos) ?? this.homePos();
      this.path = [];
    }
    const dx = this._pos.x - before.x;
    const dz = this._pos.z - before.z;
    const moved = Math.hypot(dx, dz);
    this._speed = dt > 0 ? moved / dt : 0;
    if (moved > 1e-6) this._facing = Math.atan2(dx, dz);
  }

  private step(dt: number, nowMs: number, events: CatEvent[]): void {
    const r = this.reaction;
    if (r) {
      if (r.partner && SEATED_STATES.has(r.state))
        this._pos = { x: r.partner.from.x, z: r.partner.from.z };
      return;
    }
    const a = this.activity;
    const T = CAT_TUNING;
    switch (a.kind) {
      case 'free':
        if (this.walking()) this.advance((this.free.run ? T.runSpeed : T.walkSpeed) * dt, 0);
        return;
      case 'exclusive': {
        const p = this.players.get(a.playerId);
        if (!p) return;
        if (ANCHORED_STATES.has(INTERACTIONS[a.interaction].catReaction)) {
          // 앉은 채 안기를 신청했으면 서버가 이 틱 뒤에 일으킨다
          const at = p.stand ?? p.pos;
          this._pos = { x: at.x, z: at.z };
          return;
        }
        this.pursue(p, this.pace(p.pos, T.followSpeed), dt, nowMs);
        return;
      }
      case 'chase': {
        const p = this.players.get(a.chase.targetId);
        if (p) this.pursue(p, this.pace(p.pos, T.chaseSpeed), dt, nowMs);
        return;
      }
      case 'demand': {
        const p = this.players.get(a.playerId);
        if (p) this.pursue(p, this.pace(p.pos, T.walkSpeed), dt, nowMs);
        return;
      }
      case 'approach': {
        const p = this.players.get(a.playerId);
        if (!p) return;
        if (!a.still || dist(p.pos, a.still.at) > T.standUpDist)
          a.still = { at: { x: p.pos.x, z: p.pos.z }, since: nowMs };
        const stroll = dist(this._pos, p.pos) > T.approachRunDist ? T.runSpeed : T.walkSpeed;
        // 부른 사람은 기다리고 있으니 빨리 간다
        const speed = a.purpose === 'called' ? this.pace(p.pos, T.followSpeed) : stroll;
        a.arrived = false;
        this.pursue(p, speed, dt, nowMs);
        const goal = this.sideOf(p);
        if (dist(this._pos, goal) <= this.stopDist(p, goal) + 0.05)
          this.arrive(a, p.pos, nowMs, events);
        return;
      }
    }
  }

  private arrive(
    a: Extract<Activity, { kind: 'approach' }>,
    at: Vec2,
    nowMs: number,
    events: CatEvent[],
  ): void {
    this.path = [];
    switch (a.purpose) {
      case 'demand':
        this.activity = {
          kind: 'demand',
          playerId: a.playerId,
          until: nowMs + CAT_TUNING.demandTimeoutMs,
        };
        this.demandCooldown.set(a.playerId, nowMs + CAT_TUNING.demandCooldownMs);
        events.push({ type: 'demand', playerId: a.playerId });
        return;
      case 'rub':
      case 'greet':
        // 걷는 사람에게 비비면 시작하자마자 끊긴다. 멈춰 설 때까지 곁을 따라간다
        if (!a.still || nowMs - a.still.since < CAT_TUNING.rubStillMs) return;
        this._facing = Math.atan2(at.x - this._pos.x, at.z - this._pos.z);
        this.setReaction('rub', CAT_TUNING.rubMs, a.playerId, nowMs);
        if (a.purpose === 'greet' && a.dodges === 0) events.push({ type: 'meow' });
        return;
      case 'called':
        // 산책과 안기는 걷는 중에도 시작할 수 있다
        if (a.exclusive) {
          this.startExclusive(a.playerId, a.exclusive, nowMs, events);
          return;
        }
        if (!a.still || nowMs - a.still.since < CAT_TUNING.calledStillMs) return;
        this._facing = Math.atan2(at.x - this._pos.x, at.z - this._pos.z);
        a.arrived = true;
        return;
    }
  }

  /** 대상이 catchUpDist보다 멀어지면 caughtUpDist 안에 들 때까지 우다다 */
  private pace(goal: Vec2, base: number): number {
    const d = dist(this._pos, goal);
    if (d > CAT_TUNING.catchUpDist) this.running = true;
    else if (d <= CAT_TUNING.caughtUpDist) this.running = false;
    return this.running ? CAT_TUNING.runSpeed : base;
  }

  /** 그 주민에게 다가갈 때의 목적지. 앉아 있으면 서 있던 곳에서 자리 쪽으로 막히기 전까지 */
  private sideOf({ pos, stand }: CatPlayerView): Vec2 {
    if (!stand) return { x: pos.x, z: pos.z };
    const steps = Math.ceil(dist(stand, pos) / 0.1);
    let side = { x: stand.x, z: stand.z };
    for (let i = 1; i <= steps; i++) {
      const next = {
        x: stand.x + ((pos.x - stand.x) * i) / steps,
        z: stand.z + ((pos.z - stand.z) * i) / steps,
      };
      if (!this.onFloor(next)) break;
      side = next;
    }
    return side;
  }

  /** 목적지(sideOf) 앞에서 멈추는 거리: 몸과 stopDist만큼 남기되, 집에서는 가구 위에 서지 않게 더 다가간다 */
  private stopDist(p: CatPlayerView, goal: Vec2): number {
    let stop = Math.max(0, CAT_TUNING.stopDist - dist(goal, p.pos));
    if (!this.guest) return stop;
    const d = dist(this._pos, goal);
    while (stop > 0) {
      const k = Math.min(1, stop / Math.max(d, 1e-6));
      const at = {
        x: goal.x + (this._pos.x - goal.x) * k,
        z: goal.z + (this._pos.z - goal.z) * k,
      };
      if (this.onFloor(at)) return stop;
      stop = Math.max(0, stop - 0.1);
    }
    return 0;
  }

  /** 움직이는 대상 쪽으로. 대상이 repathDist 넘게 움직였을 때만(최소 간격 repathMinMs) 경로를 다시 구한다. */
  private pursue(p: CatPlayerView, speed: number, dt: number, nowMs: number): void {
    const goal = this.sideOf(p);
    const stop = this.stopDist(p, goal);
    if (dist(this._pos, goal) <= stop) {
      this.path = [];
      return;
    }
    const stale =
      this.path.length === 0 ||
      this.pathGoal === null ||
      dist(goal, this.pathGoal) > CAT_TUNING.repathDist;
    if (stale && nowMs >= this.repathAt) {
      this.repathAt = nowMs + CAT_TUNING.repathMinMs;
      this.pathGoal = { x: goal.x, z: goal.z };
      const target = nearestWalkable(this.map, goal);
      if (!target) this.path = [];
      else if (segmentClear(this.map, this._pos, target)) this.path = [target];
      else this.path = findPath(this.map, this._pos, target) ?? [];
    }
    this.advance(speed * dt, stop);
  }

  /** 경로를 따라 budget(m)만큼 간다. 마지막 점 앞 stopDist에서 멈춘다. */
  private advance(budget: number, stopDist: number): void {
    let left = budget;
    while (left > 1e-9) {
      const next = this.path[0];
      if (!next) return;
      const last = this.path.length === 1;
      const d = dist(this._pos, next);
      const usable = last ? Math.max(0, d - stopDist) : d;
      if (usable <= left) {
        if (last) {
          this.stepToward(next, usable, d);
          this.path = [];
        } else {
          this._pos = { x: next.x, z: next.z };
          this.path.shift();
        }
        left -= usable;
      } else {
        this.stepToward(next, left, d);
        left = 0;
      }
    }
  }

  private stepToward(target: Vec2, amount: number, d: number): void {
    if (d < 1e-9) return;
    this._pos = {
      x: this._pos.x + ((target.x - this._pos.x) * amount) / d,
      z: this._pos.z + ((target.z - this._pos.z) * amount) / d,
    };
  }

  private prune(nowMs: number): void {
    for (const [id, until] of this.demandCooldown) {
      if (until <= nowMs) this.demandCooldown.delete(id);
    }
    for (const [id, until] of this.rubVisitAt) {
      if (until <= nowMs) this.rubVisitAt.delete(id);
    }
    for (const [id, until] of this.patWindows) {
      if (until < nowMs) this.patWindows.delete(id);
    }
    for (const id of this.demandRollAt.keys()) {
      if (!this.players.has(id)) this.demandRollAt.delete(id);
    }
  }
}
