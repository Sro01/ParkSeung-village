import { randomInt, randomUUID } from 'node:crypto';
import {
  ClientState,
  CloseCode,
  defineRoom,
  Room,
  type AuthContext,
  type Client,
} from '@colyseus/core';
import {
  CLONE_STILL,
  cloneTicks,
  createCloneMatch,
  type CloneMatch,
  type CloneMatchEvent,
  type ClonePlayer,
} from '@psv/game-core';
import {
  CLONE_MAP_IDS,
  CLONE_MAPS,
  CLONE_TUNING,
  cloneJoinOptionsSchema,
  cloneMessageSchemas,
  RECONNECT_GRACE_SEC,
  ROOM_CLOSE_REPLACED,
  type CloneAction,
  type CloneJoinOptions,
  type CloneMapId,
  type CloneResultWay,
  type CloneServerMessages,
} from '@psv/shared';
import type { z } from 'zod';
import { finishCloneMatch, winsOf } from '../db/cloneMatches';
import type { Db } from '../db/database';
import {
  CODE_GUESS_RULES,
  createLimits,
  KeyedLimiter,
  MAX_MESSAGES_PER_SEC,
  type RateRule,
  type TokenBucket,
} from '../rateLimit';
import { enterRoom, exitRoom, type ResidentRoom } from './activeRooms';
import { CloneMemberState, CloneState, showCats } from './cloneState';
import { HeldSeats } from './heldSeats';
import { checkResident, checkVillageCode, joinError, type CodeGuard } from './joinChecks';
import { notifyVillagePlay } from './VillageRoom';

const { tickMs, room: seats, match: rules, move } = CLONE_TUNING;

type MessageType = keyof typeof cloneMessageSchemas;
type Received<K extends MessageType> = z.output<(typeof cloneMessageSchemas)[K]>;

const RATES: Record<MessageType, RateRule> = {
  // 신호가 막혔다 풀리면 밀린 입력이 한꺼번에 온다
  input: { burst: 30, perSec: 20 },
  ready: { burst: 5, perSec: 2 },
  pickMap: { burst: 5, perSec: 3 },
  again: { burst: 3, perSec: 1 },
};

/** 새로 시키지 않으면 더 바뀌지 않는 동작 */
const RESTING: ReadonlySet<CloneAction> = new Set(['idle', 'groom', 'loaf']);

/** 씅질이 id와 자리가 여기서 나온다. 씨앗이 짧은 난수는 밖에 보이는 id로 되짚어 사람을 알아낼 수 있다 */
const secureRandom = () => randomInt(0, 2 ** 32) / 2 ** 32;

/** onAuth에서 검증을 마친 입장 정보. code는 정규화된 것이다 */
type CloneAuth = CloneJoinOptions;
type CloneClient = Client<{ auth: CloneAuth }>;
type Result = CloneServerMessages['result'];

/** 서버 메모리에만 두는 사람 정보. 키는 공개 id(세션 id) */
interface Member extends Pick<CloneAuth, 'playerId' | 'nickname' | 'gender' | 'outfit'> {
  wins: number;
  /** 나갔다. 판에서 빠지는 것은 다음 틱이라 그때까지 명단에 남는다 */
  leaving: boolean;
  /** 막 붙거나 다시 붙어, 본인에게만 가는 값을 아직 받지 못했다 */
  fresh: boolean;
  /** 받았지만 아직 틱에 쓰이지 않은 입력의 번호 */
  newSeq: number | null;
  /** 새 입력이 없어도 밀던 방향으로 더 걸을 틱. 멈춰 있으면 null */
  walkLeft: number | null;
  /** 이번 판의 마지막 ack */
  ack: CloneServerMessages['ack'] | null;
  /** 방금 끝난 판의 결과. 대기실로 돌아가겠다고 하면(결과를 봤으면) 비운다 */
  result: Result | null;
  limits: Record<MessageType, TokenBucket>;
}

type Handler<K extends MessageType> = (
  id: string,
  member: Member,
  row: CloneMemberState,
  msg: Received<K>,
) => void;

// 친구 마을 코드 → 열려 있는 게임 방. 마을마다 하나다
const cloneRooms = new Map<string, CloneRoom>();

/** 이전 코드로 두 사람이 합쳐지면 열린 게임 방의 승리도 새 ID로 간다(DB는 routes가 옮긴다) */
export function notifyClonePlayerMerged(fromId: string, toId: string): void {
  for (const room of cloneRooms.values()) room.mergePlayer(fromId, toId);
}

function authorize(db: Db, options: unknown, guard: CodeGuard, context: AuthContext): CloneAuth {
  const parsed = cloneJoinOptionsSchema.safeParse(options);
  if (!parsed.success) throw joinError('BAD_OPTIONS');
  const nickname = checkResident(parsed.data);
  const { code } = checkVillageCode(db, guard, context, parsed.data);
  if (cloneRooms.get(code)?.hasReachedMaxClients()) throw joinError('VILLAGE_FULL');
  return { ...parsed.data, nickname, code };
}

/**
 * 친구 마을마다 하나인 "분신 씅질이" 방. `defineCloneRoom(db, guard)`로 등록한다.
 * 어느 씅질이가 사람인지 드러나지 않게, 판 중에는 받은 것을 적어 두기만 하고 상태는 틱에서만 바꾼다
 */
export abstract class CloneRoom
  extends Room<{ state: CloneState; client: CloneClient }>
  implements ResidentRoom
{
  protected abstract readonly db: Db;

  override state = new CloneState();
  readonly members = new Map<string, Member>();
  /** 진행 중이거나 결과를 보이고 있는 판 */
  match: CloneMatch | null = null;
  /** 연결이 끊긴 뒤 같은 자리로 돌아올 수 있는 시간(초). */
  reconnectGraceSec = RECONNECT_GRACE_SEC;
  /** 서버 시각. 테스트가 가짜 시계로 바꾼다 */
  now: () => number = () => Date.now();
  /** false면 타이머가 돌아도 틱을 건너뛴다(테스트가 tick()으로 직접 돌림) */
  autoTick = true;

  #code = '';
  /** 이번 판에 나온 사람(중간에 나간 사람 포함) */
  #roster: ReadonlyMap<string, Member> = new Map();
  /** 방금 끝난 판. seen = 이긴 사람이 결과를 보고 대기실로 가거나 나갔다 */
  #result: { winner: Member | null; seen: boolean; message: Omit<Result, 'coin'> } | null = null;
  #timer: NodeJS.Timeout | undefined;
  readonly #held = new HeldSeats(this);

  override onCreate({ code }: { code: string }) {
    // 정원·잠금 때문에 빈 방을 못 찾아도 같은 마을의 두 번째 방은 만들지 않는다
    if (cloneRooms.has(code)) throw joinError('VILLAGE_FULL');
    this.#code = code;
    cloneRooms.set(code, this);
    this.maxClients = seats.capacity;
    this.maxMessagesPerSecond = MAX_MESSAGES_PER_SEC;
    this.patchRate = tickMs;

    // 모르는 메시지 종류는 연결을 끊지 않고 조용히 버린다.
    this.onMessage('*', () => undefined);
    this.handle(
      'input',
      (id, member, row, msg) => this.takeInput(id, member, row, msg),
      // 마지막 방향(멈춤)까지 버리면 혼자 계속 걷게 된다. 동작만 버린다
      (id, member, row, msg) => this.takeInput(id, member, row, { ...msg, act: null }),
    );
    this.handle('ready', (_id, member, row, { on }) => {
      if (!this.backToLobby(member)) return;
      const others = this.rows().filter((r) => r.ready && r !== row).length;
      row.ready = on && others < seats.maxPlayers;
    });
    this.handle('again', (_id, member) => {
      this.backToLobby(member);
    });
    this.handle('pickMap', (_id, _member, _row, { map }) => {
      if (this.state.phase !== 'playing') this.state.pick = map ?? '';
    });
  }

  override onJoin(client: CloneClient) {
    const { auth, sessionId } = client;
    // joinById로 다른 마을의 방에 끼어드는 것을 막는다
    if (!auth || auth.code !== this.#code) throw joinError('BAD_OPTIONS');
    const { playerId, nickname, gender, outfit } = auth;
    const wins = winsOf(this.db, playerId);
    enterRoom(playerId, this);

    const member: Member = {
      ...{ playerId, nickname, gender, outfit, wins },
      ...{ leaving: false, fresh: true, newSeq: null, walkLeft: null, ack: null, result: null },
      limits: createLimits(RATES, this.now()),
    };
    const { phase } = this.state;
    // 결과를 못 본 승자가 새로 들어왔으면 대기실이 된 뒤에도 준다
    if (phase === 'result' || (phase === 'lobby' && this.isWinner(member) && !this.#result?.seen))
      member.result = this.resultFor(member);
    this.members.set(sessionId, member);
    const row = new CloneMemberState();
    row.id = sessionId;
    row.nickname = nickname;
    row.wins = wins;
    this.state.members.set(sessionId, row);
  }

  override onDrop(client: CloneClient) {
    const { sessionId } = client;
    const member = this.members.get(sessionId);
    if (!member || member.leaving) return;
    // 판 중에는 명단의 어떤 칸도 바뀌지 않는다(ready는 시작할 때 이미 꺼졌다). 바뀌면 그때 멈춘 씅질이가 이 사람이다
    const row = this.state.members.get(sessionId);
    if (row) row.ready = false;
    this.match?.input(sessionId, CLONE_STILL);
    member.newSeq = member.walkLeft = null;
    this.#held.hold(client, this.reconnectGraceSec, () => this.removeSeat(sessionId));
  }

  override onReconnect(client: CloneClient) {
    this.#held.resume(client);
    const member = this.members.get(client.sessionId);
    // 유예 중에 같은 사람이 다른 연결로 들어와 자리가 정리됐다.
    if (!member || member.leaving) client.leave(ROOM_CLOSE_REPLACED);
    else member.fresh = true;
  }

  override onLeave(client: CloneClient, code?: number) {
    // 다시 붙는 도중에 끊긴 것은 스스로 나간 것이 아니다
    if (code === CloseCode.FAILED_TO_RECONNECT) {
      this.onDrop(client);
      return;
    }
    const member = this.members.get(client.sessionId);
    if (code === CloseCode.CONSENTED && member) this.sawResult(member);
    this.removeSeat(client.sessionId);
  }

  override onDispose() {
    clearTimeout(this.#timer);
    for (const member of this.members.values()) exitRoom(member.playerId, this);
    if (cloneRooms.get(this.#code) === this) cloneRooms.delete(this.#code);
  }

  /** 상태를 보내기 직전마다(판 중에는 틱마다, 아니면 patchRate마다) */
  override onBeforePatch() {
    // 나간 사람과 새로 들어온 사람이 다 반영된 명단으로 본다. 메시지마다 보면 새로고침한 사람을 빼고 시작할 수 있다
    if (this.state.phase === 'lobby') this.startIfReady();
    // 끊긴 동안 보낸 것은 사라진다. 공개 상태를 받은 뒤에 지금 값을 통째로 보낸다
    for (const [id, member] of this.members) {
      if (member.fresh && this.clients.get(id)?.state === ClientState.JOINED) {
        member.fresh = false;
        this.sendCurrent(id, member);
      }
    }
  }

  nicknameOf(playerId: string): string | undefined {
    for (const member of this.members.values())
      if (member.playerId === playerId) return member.nickname;
    return undefined;
  }

  evict(playerId: string): void {
    for (const [id, member] of [...this.members]) {
      if (member.playerId !== playerId || member.leaving) continue;
      this.removeSeat(id);
      this.clients.get(id)?.leave(ROOM_CLOSE_REPLACED);
    }
  }

  mergePlayer(fromId: string, toId: string): void {
    const here = [...this.members.values()].some((m) => m.playerId === fromId && !m.leaving);
    if (here) {
      // 이제 같은 사람이므로 toId로 머물던 자리는 정리한다
      exitRoom(fromId, this);
      enterRoom(toId, this);
    }
    for (const member of this.everyone()) if (member.playerId === fromId) member.playerId = toId;
  }

  /** 판이 돌아가는 중인지(판이 없으면 틱도 없다) */
  get ticking(): boolean {
    return this.#timer !== undefined;
  }

  /** 판 한 틱. 이 안에서만 씅질이와 판의 상태가 바뀌고, 끝에서 한 번에 보낸다 */
  tick(): void {
    const { match } = this;
    if (!match || !this.ticking) return;
    this.stopSilent(match);
    const events = match.step();
    showCats(this.state, match.cats);
    this.state.tick = match.tick;
    for (const event of events) this.apply(match, event);
    if (events.some((e) => e.type === 'out'))
      for (const player of match.players) if (player.out) this.sendIdentities(player.key, match);
    this.acknowledge(match.tick);
    // 끝난 판은 모두 하던 동작을 마치고 꺼지던 씅질이가 목록에서 빠질 때까지 돌린다
    if (this.state.phase === 'result' && match.cats.every((c) => RESTING.has(c.action)))
      this.stopTicking();
    this.broadcastPatch();
  }

  private apply(match: CloneMatch, event: CloneMatchEvent): void {
    switch (event.type) {
      case 'out':
        this.revealResident(match, event.key);
        break;
      case 'ate':
        this.sendSelf(event.key, match);
        break;
      case 'bugeo':
        this.broadcast('bugeo', { bowl: event.bowl } satisfies CloneServerMessages['bugeo'], {
          afterNextPatch: true,
        });
        break;
      case 'end':
        this.finish(match, event.winner, event.way);
    }
  }

  private revealResident(match: CloneMatch, id: string): void {
    const member = this.#roster.get(id);
    const player = match.players.find((p) => p.key === id);
    if (!member || !player) return;
    for (const to of this.members.keys()) this.sendReveal(to, player);
    if (member.leaving) this.forget(id);
    else {
      const row = this.state.members.get(id);
      if (row) row.role = 'out';
      this.sendSelf(id, match);
    }
  }

  private finish(match: CloneMatch, winnerId: string | null, way: CloneResultWay | 'empty'): void {
    if (way === 'empty') {
      this.openLobby();
      return;
    }
    const winner = this.#roster.get(winnerId ?? '') ?? null;
    this.record(winner);
    const players = match.players.map(({ key, cat }) => {
      const { nickname = '', wins = 0 } = this.#roster.get(key) ?? {};
      return { member: key, nickname, cat, wins };
    });
    const { matchId } = this.state;
    this.#result = { winner, seen: false, message: { matchId, way, winner: winnerId, players } };
    this.state.phase = 'result';
    for (const [id, member] of this.members) {
      member.result = this.resultFor(member);
      if (member.result) this.tell(id, 'result', member.result);
    }
  }

  private isWinner({ playerId }: Member): boolean {
    return this.#result?.winner?.playerId === playerId;
  }

  private sawResult(member: Member): void {
    member.result = null;
    if (this.#result && this.isWinner(member)) this.#result.seen = true;
  }

  /** 이긴 사람이 새로 들어와도 코인을 받는다. 클라이언트가 matchId로 한 번만 준다 */
  private resultFor(member: Member): Result | null {
    if (!this.#result) return null;
    return { ...this.#result.message, coin: this.isWinner(member) ? rules.winnerCoin : 0 };
  }

  /** 승리와 마을 발전도를 남긴다. DB가 틀어져도 결과 화면은 가야 한다 */
  private record(winner: Member | null): void {
    try {
      const recorded = finishCloneMatch(this.db, {
        matchId: this.state.matchId,
        code: this.#code,
        winner,
        nowMs: this.now(),
      });
      for (const member of this.everyone()) member.wins = winsOf(this.db, member.playerId);
      for (const row of this.rows()) row.wins = this.members.get(row.id)?.wins ?? row.wins;
      if (recorded?.village) notifyVillagePlay(this.#code, recorded.village);
    } catch (err) {
      console.error('분신 씅질이 판 기록 실패', err);
    }
  }

  private startIfReady(): void {
    const rows = this.rows();
    const ready = rows.filter((r) => r.ready);
    const needed = Math.max(seats.minPlayers, Math.min(rows.length, seats.maxPlayers));
    if (ready.length < needed) return;

    const { state } = this;
    const map = (state.pick as CloneMapId | '') || CLONE_MAP_IDS[randomInt(CLONE_MAP_IDS.length)]!;
    const match = createCloneMatch({
      map: CLONE_MAPS[map],
      players: ready.map((r) => r.id),
      random: secureRandom,
    });
    this.match = match;
    this.#roster = new Map(ready.map(({ id }) => [id, this.members.get(id)!]));
    this.#result = null;
    for (const member of this.members.values())
      Object.assign(member, { newSeq: null, walkLeft: null, ack: null, result: null });
    for (const row of ready) {
      row.ready = false;
      row.role = 'playing';
    }
    state.phase = 'playing';
    state.matchId = randomUUID();
    state.map = map;
    state.tick = match.tick;
    showCats(state, match.cats);
    for (const { key } of match.players) this.sendSelf(key, match);
    this.startTicking();
  }

  /** 결과를 다 본 사람이 대기실로 간다. 결과 단계면 방 전체가 대기실이 된다. 판 중이면 false */
  private backToLobby(member: Member): boolean {
    if (this.state.phase === 'playing') return false;
    if (this.state.phase === 'result') this.openLobby();
    this.sawResult(member);
    return true;
  }

  private openLobby(): void {
    this.stopTicking();
    this.match = null;
    this.#roster = new Map();
    this.state.phase = 'lobby';
    showCats(this.state, []);
    for (const row of this.rows()) row.role = 'waiting';
  }

  private startTicking(): void {
    // 틱 끝에서 직접 보낸다. 타이머가 둘이면 서로 어긋나 걸음이 들쭉날쭉해진다
    this.patchRate = null;
    let due = performance.now() + tickMs;
    const run = () => {
      due += tickMs;
      // 한 틱 넘게 밀렸으면 몰아서 돌리지 않고 그만큼 늦춘다
      if (due < performance.now()) due = performance.now() + tickMs;
      // tick()이 판을 끝내며 stopTicking으로 지울 수 있게 다음 타이머를 먼저 건다
      this.#timer = setTimeout(run, due - performance.now());
      if (this.autoTick) this.tick();
    };
    this.#timer = setTimeout(run, tickMs);
  }

  private stopTicking(): void {
    if (this.#timer === undefined) return;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.patchRate = tickMs;
  }

  private takeInput(
    id: string,
    member: Member,
    row: CloneMemberState,
    { seq, ...input }: Received<'input'>,
  ): void {
    if (this.state.phase !== 'playing' || row.role !== 'playing') return;
    this.match?.input(id, input);
    member.newSeq = seq;
    member.walkLeft = input.x || input.z ? cloneTicks(move.inputExpireMs) : null;
  }

  /** 전파만 끊겨 소식이 없는 사람을 멈춰 세운다. 끊긴 것을 소켓이 알아채기까지는 더 걸린다 */
  private stopSilent(match: CloneMatch): void {
    for (const [id, member] of this.#roster) {
      if (member.walkLeft === null || member.walkLeft-- > 0) continue;
      member.walkLeft = null;
      match.input(id, CLONE_STILL);
    }
  }

  /** 시작을 세는 동안에도 보낸다. 클라이언트가 이것으로 서버 틱과 자기 틱의 차이를 잰다 */
  private acknowledge(tick: number): void {
    for (const [id, member] of this.#roster) {
      if (member.newSeq === null) continue;
      member.ack = { seq: member.newSeq, tick };
      member.newSeq = null;
      this.tell(id, 'ack', member.ack);
    }
  }

  /** 막 붙은 사람에게 공개 상태만으로는 모르는 지금 값을 통째로 */
  private sendCurrent(id: string, { ack, result }: Member): void {
    const { match } = this;
    for (const player of match?.players ?? [])
      if (match?.cats.some((c) => c.id === player.cat && c.action === 'reveal'))
        this.sendReveal(id, player);
    if (match?.players.some((p) => p.key === id)) {
      this.sendSelf(id, match);
      if (ack) this.tell(id, 'ack', ack);
      if (this.state.members.get(id)?.role === 'out') this.sendIdentities(id, match);
    }
    if (result) this.tell(id, 'result', result);
  }

  private sendSelf(id: string, { players }: CloneMatch): void {
    const player = players.find((p) => p.key === id);
    if (!player) return;
    const { cat, eaten, out } = player;
    this.tell(id, 'self', { matchId: this.state.matchId, cat, eaten, out });
  }

  /** 탈락한 씅질이 안의 주민. 모두에게 공개된 것이다 */
  private sendReveal(to: string, { key, cat }: ClonePlayer): void {
    const member = this.#roster.get(key);
    if (!member) return;
    const { nickname, gender, outfit } = member;
    this.tell(to, 'reveal', { cat, member: key, nickname, gender, outfit });
  }

  private sendIdentities(id: string, { players }: CloneMatch): void {
    const seen = ({ key, cat }: ClonePlayer) => ({
      member: key,
      nickname: this.#roster.get(key)?.nickname ?? '',
      cat,
    });
    this.tell(id, 'identities', {
      matchId: this.state.matchId,
      players: players.filter((p) => !p.out).map(seen),
    });
  }

  /** 한 사람에게. 아직 덜 붙은 사람에게는 붙은 뒤 onBeforePatch가 한꺼번에 보낸다 */
  private tell<K extends keyof CloneServerMessages>(
    id: string,
    type: K,
    message: CloneServerMessages[K],
  ): void {
    const member = this.members.get(id);
    if (!member || member.leaving || member.fresh) return;
    this.clients.get(id)?.send(type, message, { afterNextPatch: true });
  }

  /** 자리를 비운다. 판에 남아 있던 사람은 다음 틱에 탈락한 뒤 명단에서 빠진다 */
  private removeSeat(id: string): void {
    const member = this.members.get(id);
    if (!member || member.leaving) return;
    this.#held.release(id);
    exitRoom(member.playerId, this);
    if (this.state.phase === 'playing' && this.state.members.get(id)?.role === 'playing') {
      member.leaving = true;
      this.match?.leave(id);
    } else this.forget(id);
  }

  private forget(id: string): void {
    this.members.delete(id);
    this.state.members.delete(id);
  }

  private rows(): CloneMemberState[] {
    return [...this.state.members.values()];
  }

  /** 방에 있는 사람과, 이번 판에 나왔다가 나간 사람 */
  private everyone(): Set<Member> {
    return new Set([...this.members.values(), ...this.#roster.values()]);
  }

  private handle<K extends MessageType>(
    type: K,
    fn: Handler<K>,
    /** 빈도 제한에 걸렸을 때(없으면 조용히 버린다) */
    limited?: Handler<K>,
  ): void {
    this.onMessage(type, ({ sessionId }: CloneClient, raw: unknown) => {
      const member = this.members.get(sessionId);
      const row = this.state.members.get(sessionId);
      if (!member || member.leaving || !row) return;
      const parsed = cloneMessageSchemas[type].safeParse(raw);
      if (!parsed.success) return;
      const take = member.limits[type].take(this.now()) ? fn : limited;
      take?.(sessionId, member, row, parsed.data as Received<K>);
    });
  }
}

/** `defineServer({ rooms: { [CLONE_ROOM]: defineCloneRoom(db, guard) } })` */
export function defineCloneRoom(
  db: Db,
  guard: CodeGuard = { codeGuesses: new KeyedLimiter(CODE_GUESS_RULES), trustProxy: false },
) {
  class BoundCloneRoom extends CloneRoom {
    protected override readonly db = db;

    // 매치메이킹 전에 불린다. 여기서 고친 code가 그대로 filterBy와 onCreate에 쓰인다.
    static override async onAuth(
      _token: string,
      options: unknown,
      context: AuthContext,
    ): Promise<CloneAuth> {
      const auth = authorize(db, options, guard, context);
      (options as Record<string, unknown>).code = auth.code;
      return auth;
    }
  }
  return defineRoom(BoundCloneRoom).filterBy(['code']);
}
