import {
  CatBrain,
  dayKey,
  type CatEvent,
  type CatPlayerView,
  type GuestHome,
} from '@psv/game-core';
import {
  DAILY_BONUS_SOURCES,
  GREETING_RANGE,
  INTERACT_RANGE,
  INTERACT_RANGE_SLACK,
  INTERACTIONS,
  isExclusiveInteraction,
  type AffinitySource,
  type DailyBonusSource,
  type ExclusiveInteractionId,
  type InteractionId,
  type InteractRejectReason,
  type MapDef,
  type SeatPose,
  type ServerMessages,
  type Vec2,
} from '@psv/shared';
import type { PlayerState, RoomState } from './state';

export const CAT_TICK_MS = 100;
const REACH = INTERACT_RANGE + INTERACT_RANGE_SLACK;
/** 독점은 정의의 durationMs 중 이만큼은 채워야 친밀도를 준다(시작하자마자 끊어 반복 획득하지 못하게) */
export const EXCLUSIVE_MIN_SHARE = 0.5;

/** 컨트롤러가 방에 바라는 것. 방 밖(SQL·소켓)은 모른다. */
export interface CatRoomPort {
  readonly state: RoomState;
  /** 공개 id → 원본 playerId(하루 횟수·첫 인사를 재접속해도 이어 가려고) */
  playerIdOf(publicId: string): string | undefined;
  /** 주민의 몸이 있는 곳(앉아 있으면 그 자리) */
  bodyOf(player: PlayerState): Vec2;
  /** 앉아 있으면 일으킨다. keep에 든 자세의 자리면 그대로 둔다 */
  standUp(player: PlayerState, keep?: readonly SeatPose[]): void;
  send<K extends keyof ServerMessages>(publicId: string, type: K, message: ServerMessages[K]): void;
  broadcast<K extends keyof ServerMessages>(type: K, message: ServerMessages[K]): void;
}

type InteractResult = { ok: true } | { ok: false; reason: InteractRejectReason };

/** 앉은 채 할 수 있는 무릎·배 위 자세와 자리. 나머지 자리에서 하면 일어나 바닥에서 한다 */
const SEAT_POSES: Partial<Readonly<Record<InteractionId, readonly SeatPose[]>>> = {
  // 누워 있었으면 침대에서 몸만 일으켜 앉는다
  lapSit: ['sit', 'lie'],
  napTogether: ['lie'],
};

const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);
const isDailyBonus = (s: AffinitySource): s is DailyBonusSource =>
  (DAILY_BONUS_SOURCES as readonly AffinitySource[]).includes(s);

/**
 * 방 하나의 씅질이. CatBrain을 틱으로 돌리고, 이벤트를 스키마·브로드캐스트·친밀도 지급으로 바꾼다.
 * 씅질이에게 넘기는 id와 이벤트의 playerId는 모두 공개 id(세션 id)다.
 */
export class CatController {
  readonly brain: CatBrain;
  readonly #port: CatRoomPort;
  #day: string;
  #dayCheckedMinute = NaN;
  #lastTickAt: number;
  /** 오늘 첫 인사를 받은 playerId */
  readonly #greeted = new Set<string>();
  /** 오늘 친밀도를 받은 횟수: `${playerId}:${interaction}` */
  readonly #daily = new Map<string, number>();
  /** 답을 기다리는 주민: 독점 추첨(다음 틱) 전이거나 씅질이가 걸어오는 중 */
  readonly #awaiting = new Map<string, InteractionId>();
  /** 지금 독점이 시작된 시각·종류(끝났을 때 친밀도를 줄지 정하려고) */
  #exclusiveStart: { kind: ExclusiveInteractionId; at: number } | null = null;
  readonly #guest: GuestHome | null;

  /** guest: 마이룸에 초대됐으면 그 집. 친밀도를 주지 않는다 */
  constructor(
    port: CatRoomPort,
    map: MapDef,
    rand: () => number,
    nowMs: number,
    seatedMaxMs?: number,
    guest: GuestHome | null = null,
  ) {
    this.#port = port;
    this.#guest = guest;
    this.#day = dayKey(nowMs);
    this.#lastTickAt = nowMs;
    this.brain = new CatBrain(map, this.#day, rand, seatedMaxMs, guest);
    this.sync();
  }

  /** 멈춰 있다가 다시 돌 때 긴 dt로 한 번에 뛰지 않게 */
  resume(nowMs: number): void {
    this.#lastTickAt = nowMs;
  }

  tick(nowMs: number, players: readonly CatPlayerView[]): void {
    this.rollDay(nowMs);
    const events = this.brain.tick(nowMs - this.#lastTickAt, nowMs, players);
    this.#lastTickAt = nowMs;
    this.apply(events, nowMs, null);
    this.answerWaiting(events, nowMs);
    this.greetNewcomers(players);
    this.sync();
  }

  /**
   * interact·requestExclusive 처리. 결과는 보낸 주민에게 interactResult로 한 번 간다.
   * 씅질이가 곁에 없으면 그 주민에게 걸어온 뒤에 답한다. 독점은 추첨부터 하고, 떨어진 사람에게는 바로 busy를 보낸다.
   */
  interact(publicId: string, interaction: InteractionId, nowMs: number): void {
    const result = this.tryInteract(publicId, interaction, nowMs);
    if (result !== null) this.#port.send(publicId, 'interactResult', { interaction, ...result });
    this.sync();
  }

  /** 상호작용 거리 안에서만. 받아 줄지(북어·팡팡 직후, 추격 중 북어 뒤)는 CatBrain이 정한다 */
  patResult(publicId: string, taps: number, windowMs: number, nowMs: number): void {
    const player = this.#port.state.players.get(publicId);
    if (!player || player.frozen || !this.inReach(player)) return;
    this.apply(this.brain.patResult(publicId, taps, windowMs, nowMs), nowMs, publicId);
    this.sync();
  }

  endExclusive(publicId: string, nowMs: number): void {
    this.apply(this.brain.endExclusive(publicId, nowMs), nowMs, publicId);
    this.sync();
  }

  /** 추첨이나 씅질이를 기다리다 얼었다. 신청한 사람에게는 다음 틱에 busy로 답한다 */
  cancelRequest(publicId: string, nowMs: number): void {
    this.brain.cancelRequest(publicId, nowMs);
  }

  ignoreDemand(publicId: string, nowMs: number): void {
    this.brain.ignoreDemand(publicId, nowMs);
  }

  /** 주민이 제자리에서 일어났다(움직이지 않아 거리로는 알 수 없다) */
  stoodUp(publicId: string, nowMs: number): void {
    this.brain.standUp(publicId, nowMs);
    this.sync();
  }

  /** 퇴장·연결 끊김(재접속 유예 전): 독점·추격을 바로 푼다 */
  playerLeft(publicId: string, nowMs: number): void {
    this.#awaiting.delete(publicId);
    this.apply(this.brain.playerLeft(publicId, nowMs), nowMs, publicId);
    this.sync();
  }

  /** 7단계(집사) 입장 마중 */
  greet(publicId: string, nowMs: number): void {
    this.brain.greet(publicId, nowMs);
  }

  /** 집에서 배웅: 답을 기다리는 요청에 답하고, 안겨 있거나 앉아 있던 주민을 모두 놓아 준다 */
  dismiss(nowMs: number): void {
    for (const [publicId, interaction] of this.#awaiting)
      this.#port.send(publicId, 'interactResult', { interaction, ok: false, reason: 'busy' });
    this.#awaiting.clear();
    for (const publicId of this.#port.state.players.keys()) this.playerLeft(publicId, nowMs);
    this.brain.leaveSpot();
    this.sync();
  }

  /** 마이룸 배치나 앉은 사람이 바뀐 뒤 */
  homeChanged(nowMs: number): void {
    this.brain.homeChanged(nowMs);
    this.sync();
  }

  /** 보이는 씅질이(숨숨집 안 등)와 서버 위치 가운데 가까운 쪽이 손에 닿는지 */
  private inReach(player: PlayerState): boolean {
    const body = this.#port.bodyOf(player);
    return Math.min(distance(body, this.brain.pos), distance(body, this.brain.place)) <= REACH;
  }

  private rollDay(nowMs: number): void {
    // 날짜 계산이 틱에서 가장 무겁다. 날짜는 분이 바뀔 때만 바뀐다
    const minute = Math.floor(nowMs / 60_000);
    if (minute === this.#dayCheckedMinute) return;
    this.#dayCheckedMinute = minute;
    const day = dayKey(nowMs);
    if (day === this.#day) return;
    this.#day = day;
    this.#greeted.clear();
    this.#daily.clear();
    this.brain.setDay(day);
  }

  /** null이면 접수됐고, 결과는 추첨하거나 씅질이가 닿은 뒤에 보낸다 */
  private tryInteract(publicId: string, kind: InteractionId, nowMs: number): InteractResult | null {
    this.rollDay(nowMs);
    const player = this.#port.state.players.get(publicId);
    const playerId = this.#port.playerIdOf(publicId);
    if (!player || playerId === undefined || !this.#port.state.catHere)
      return { ok: false, reason: 'busy' };
    // 눈사람이 된 동안에는 손을 쓸 수 없다
    if (player.frozen) return { ok: false, reason: 'busy' };
    const def = INTERACTIONS[kind];
    if (player.level < def.minLevel) return { ok: false, reason: 'level' };
    // 추격 중엔 친밀도 획득이 멈춘다. 북어는 추격을 풀려고 드릴 수 있다.
    if (player.chased && def.needsItem !== 'bugeo') return { ok: false, reason: 'chased' };
    // 남을 쫓는 중에는 불러도 오지 않는다. 북어는 곁에 가서 드린다
    if (this.brain.chasing) {
      if (!this.inReach(player)) return { ok: false, reason: 'distance' };
    } else if (!isExclusiveInteraction(kind) && !this.brain.beside(this.#port.bodyOf(player))) {
      if (!this.brain.call(publicId, nowMs)) return { ok: false, reason: 'busy' };
      this.#awaiting.set(publicId, kind);
      return null;
    }
    return this.act(player, playerId, kind, nowMs);
  }

  /** 곁에 있는 씅질이와 어울린다(독점은 추첨에 넣는다) */
  private act(
    player: PlayerState,
    playerId: string,
    kind: InteractionId,
    nowMs: number,
  ): InteractResult | null {
    const publicId = player.id;
    const def = INTERACTIONS[kind];
    const { events, accepted } = this.brain.react(kind, publicId, nowMs);
    const mine = events.find(
      (e) => (e.type === 'bite' || e.type === 'hiss') && e.playerId === publicId,
    );
    this.apply(events, nowMs, publicId);
    if (isExclusiveInteraction(kind)) {
      if (!accepted) return { ok: false, reason: 'busy' };
      this.#awaiting.set(publicId, kind);
      return null;
    }
    if (mine?.type === 'bite') return { ok: false, reason: 'bitten' };
    if (mine?.type === 'hiss') return { ok: false, reason: 'hissed' };
    if (!accepted) return { ok: false, reason: 'busy' };
    const poses = SEAT_POSES[kind];
    if (poses) this.#port.standUp(player, poses);
    // 하루 횟수를 넘겨도 상호작용은 받아 주고 친밀도만 더 주지 않는다
    if (!player.chased && this.used(playerId, kind) < def.dailyLimit) {
      this.grant(publicId, playerId, kind);
    }
    return { ok: true };
  }

  /** 틱이 끝난 뒤: 독점이 시작됐거나 씅질이가 닿은 사람에게 답한다. 아직 오는 중이면 더 기다리고, 못 오게 됐으면 busy */
  private answerWaiting(events: readonly CatEvent[], nowMs: number): void {
    for (const [publicId, interaction] of this.#awaiting) {
      const started = events.some((e) => e.type === 'exclusiveStart' && e.playerId === publicId);
      const coming = this.brain.caller === publicId;
      if (!started && coming && !this.brain.arrived) continue;
      this.#awaiting.delete(publicId);
      const result: InteractResult = started
        ? { ok: true }
        : coming
          ? this.actOnArrival(publicId, interaction, nowMs)
          : { ok: false, reason: 'busy' };
      this.#port.send(publicId, 'interactResult', { interaction, ...result });
    }
  }

  private actOnArrival(publicId: string, kind: InteractionId, nowMs: number): InteractResult {
    this.brain.cancelRequest(publicId, nowMs);
    const player = this.#port.state.players.get(publicId);
    const playerId = this.#port.playerIdOf(publicId);
    const result = player && playerId !== undefined && this.act(player, playerId, kind, nowMs);
    return result || { ok: false, reason: 'busy' };
  }

  private used(playerId: string, kind: InteractionId): number {
    return this.#daily.get(`${playerId}:${kind}`) ?? 0;
  }

  private grant(publicId: string, playerId: string, source: AffinitySource): void {
    if (this.#guest) return;
    if (!isDailyBonus(source)) {
      const key = `${playerId}:${source}`;
      this.#daily.set(key, (this.#daily.get(key) ?? 0) + 1);
    }
    this.#port.send(publicId, 'affinityGrant', { source });
  }

  /** 이벤트를 방송하고 스키마·토스트·친밀도에 반영한다. actorId는 이 호출을 일으킨 주민 */
  private apply(events: readonly CatEvent[], nowMs: number, actorId: string | null): void {
    for (const e of events) {
      this.#port.broadcast('catEvent', e);
      switch (e.type) {
        case 'chaseStart':
          this.setPlayer(e.playerId, (p) => {
            p.chased = true;
            this.#port.standUp(p);
          });
          break;
        case 'chaseEnd':
          this.setPlayer(e.playerId, (p) => (p.chased = false));
          if (e.reason === 'gaveUp') {
            this.#port.send(e.playerId, 'toast', { kind: 'catGaveUp', params: {} });
          } else if (e.reason === 'released' && actorId !== null && actorId !== e.playerId) {
            // 367일째의 구원: 다른 주민이 북어를 드려 풀어 줬다
            this.#port.broadcast('toast', {
              kind: 'rescued',
              params: { rescuer: actorId, rescued: e.playerId },
            });
          } else if (e.reason === 'released') {
            this.#port.send(e.playerId, 'toast', { kind: 'chaseReleased', params: {} });
          }
          break;
        case 'exclusiveStart':
          this.setPlayer(e.playerId, (p) => {
            p.exclusive = e.interaction;
            this.#port.standUp(p);
          });
          this.#exclusiveStart = { kind: e.interaction, at: nowMs };
          break;
        case 'exclusiveEnd':
          this.setPlayer(e.playerId, (p) => (p.exclusive = ''));
          this.rewardExclusive(e.playerId, e.reason, nowMs);
          break;
        default:
          break;
      }
    }
  }

  private rewardExclusive(
    publicId: string,
    reason: 'timeout' | 'ended' | 'left',
    nowMs: number,
  ): void {
    const ex = this.#exclusiveStart;
    this.#exclusiveStart = null;
    if (!ex || reason === 'left') return;
    const def = INTERACTIONS[ex.kind];
    if (nowMs - ex.at < def.durationMs * EXCLUSIVE_MIN_SHARE) return;
    const playerId = this.#port.playerIdOf(publicId);
    if (playerId === undefined || this.used(playerId, ex.kind) >= def.dailyLimit) return;
    this.grant(publicId, playerId, ex.kind);
  }

  private greetNewcomers(players: readonly CatPlayerView[]): void {
    if (this.#guest) return;
    const cat = this.brain.pos;
    for (const view of players) {
      if (distance(view.pos, cat) > GREETING_RANGE) continue;
      const playerId = this.#port.playerIdOf(view.id);
      const player = this.#port.state.players.get(view.id);
      if (playerId === undefined || !player || player.chased || this.#greeted.has(playerId))
        continue;
      this.#greeted.add(playerId);
      this.grant(view.id, playerId, 'dailyGreeting');
      this.#port.broadcast('catEvent', { type: 'meow' });
    }
  }

  private setPlayer(publicId: string, fn: (p: PlayerState) => void): void {
    const p = this.#port.state.players.get(publicId);
    if (p) fn(p);
  }

  /** 바뀐 값만 써서 패치를 줄인다 */
  private sync(): void {
    const cat = this.#port.state.cat;
    const b = this.brain;
    const pos = b.pos;
    if (cat.x !== pos.x) cat.x = pos.x;
    if (cat.z !== pos.z) cat.z = pos.z;
    if (cat.ry !== b.facing) cat.ry = b.facing;
    if (cat.state !== b.state) cat.state = b.state;
    const target = b.targetId ?? '';
    if (cat.targetId !== target) cat.targetId = target;
    if (cat.mood !== b.mood) cat.mood = b.mood;
    if (cat.spot !== b.spot) cat.spot = b.spot;
  }
}
