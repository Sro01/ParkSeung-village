import { CatBrain, dayKey, type CatEvent, type CatPlayerView } from '@psv/game-core';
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
  send<K extends keyof ServerMessages>(publicId: string, type: K, message: ServerMessages[K]): void;
  broadcast<K extends keyof ServerMessages>(type: K, message: ServerMessages[K]): void;
}

type InteractResult = { ok: true } | { ok: false; reason: InteractRejectReason };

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
  #lastTickAt: number;
  /** 오늘 첫 인사를 받은 playerId */
  readonly #greeted = new Set<string>();
  /** 오늘 친밀도를 받은 횟수: `${playerId}:${interaction}` */
  readonly #daily = new Map<string, number>();
  /** 독점 요청을 접수하고 추첨 결과(다음 틱)를 기다리는 주민 */
  readonly #awaiting = new Map<string, ExclusiveInteractionId>();
  /** 지금 독점이 시작된 시각·종류(끝났을 때 친밀도를 줄지 정하려고) */
  #exclusiveStart: { kind: ExclusiveInteractionId; at: number } | null = null;
  readonly #houseGuest: boolean;

  /** houseGuest: 마이룸에 초대된 씅질이. 친밀도를 주지 않는다 */
  constructor(
    port: CatRoomPort,
    map: MapDef,
    rand: () => number,
    nowMs: number,
    seatedMaxMs?: number,
    houseGuest = false,
  ) {
    this.#port = port;
    this.#houseGuest = houseGuest;
    this.#day = dayKey(nowMs);
    this.#lastTickAt = nowMs;
    this.brain = new CatBrain(map, this.#day, rand, seatedMaxMs, houseGuest);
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
    this.answerExclusiveRequests(events);
    this.greetNewcomers(players);
    this.sync();
  }

  /**
   * interact·requestExclusive 처리. 결과는 보낸 주민에게 interactResult로 한 번 간다.
   * 독점은 접수만 하고, 추첨이 끝난 틱에 당첨자에게 ok, 나머지에게 busy를 보낸다.
   */
  interact(publicId: string, interaction: InteractionId, nowMs: number): void {
    const result = this.tryInteract(publicId, interaction, nowMs);
    if (result !== null) this.#port.send(publicId, 'interactResult', { interaction, ...result });
    this.sync();
  }

  /** 상호작용 거리 안에서만. 받아 줄지(북어·팡팡 직후, 추격 중 북어 뒤)는 CatBrain이 정한다 */
  patResult(publicId: string, taps: number, windowMs: number, nowMs: number): void {
    const player = this.#port.state.players.get(publicId);
    if (!player || distance(player, this.brain.pos) > REACH) return;
    this.apply(this.brain.patResult(publicId, taps, windowMs, nowMs), nowMs, publicId);
    this.sync();
  }

  endExclusive(publicId: string, nowMs: number): void {
    this.apply(this.brain.endExclusive(publicId, nowMs), nowMs, publicId);
    this.sync();
  }

  ignoreDemand(publicId: string, nowMs: number): void {
    this.brain.ignoreDemand(publicId, nowMs);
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
    this.answerExclusiveRequests([]);
    for (const publicId of this.#port.state.players.keys()) this.playerLeft(publicId, nowMs);
  }

  /** 마이룸 배치가 바뀐 뒤 */
  layoutChanged(): void {
    this.brain.leaveDeadEnd();
    this.sync();
  }

  private rollDay(nowMs: number): void {
    const day = dayKey(nowMs);
    if (day === this.#day) return;
    this.#day = day;
    this.#greeted.clear();
    this.#daily.clear();
    this.brain.setDay(day);
  }

  /** null이면 독점 요청이 접수돼 결과를 추첨 뒤에 보낸다 */
  private tryInteract(publicId: string, kind: InteractionId, nowMs: number): InteractResult | null {
    this.rollDay(nowMs);
    const player = this.#port.state.players.get(publicId);
    const playerId = this.#port.playerIdOf(publicId);
    if (!player || playerId === undefined || !this.#port.state.catHere)
      return { ok: false, reason: 'busy' };
    const def = INTERACTIONS[kind];
    if (player.level < def.minLevel) return { ok: false, reason: 'level' };
    // 추격 중엔 친밀도 획득이 멈춘다. 북어는 추격을 풀려고 드릴 수 있다.
    if (player.chased && def.needsItem !== 'bugeo') return { ok: false, reason: 'chased' };
    if (distance(player, this.brain.pos) > REACH) return { ok: false, reason: 'distance' };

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
    // 하루 횟수를 넘겨도 상호작용은 받아 주고 친밀도만 더 주지 않는다
    if (!player.chased && this.used(playerId, kind) < def.dailyLimit) {
      this.grant(publicId, playerId, kind);
    }
    return { ok: true };
  }

  private answerExclusiveRequests(events: readonly CatEvent[]): void {
    for (const [publicId, interaction] of this.#awaiting) {
      const won = events.some((e) => e.type === 'exclusiveStart' && e.playerId === publicId);
      this.#port.send(
        publicId,
        'interactResult',
        won ? { interaction, ok: true } : { interaction, ok: false, reason: 'busy' },
      );
    }
    this.#awaiting.clear();
  }

  private used(playerId: string, kind: InteractionId): number {
    return this.#daily.get(`${playerId}:${kind}`) ?? 0;
  }

  private grant(publicId: string, playerId: string, source: AffinitySource): void {
    if (this.#houseGuest) return;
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
          this.setPlayer(e.playerId, (p) => (p.chased = true));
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
          this.setPlayer(e.playerId, (p) => (p.exclusive = e.interaction));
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
    if (this.#houseGuest) return;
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
  }
}
