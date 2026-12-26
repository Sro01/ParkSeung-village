import { randomBytes } from 'node:crypto';
import {
  canDecorate,
  dropSpot,
  DRY_BODY,
  dryBody,
  firstSnowTarget,
  flightEnd,
  hitBody,
  isFrozen,
  isWarm,
  judgedJumpHeight,
  jumpHeight,
  nextBodyChange,
  rolledRadius,
  settleBody,
  SNOW_BODY_RADIUS,
  snowmanFits,
  snowmanTargets,
  snowObstacles,
  snowOn,
  stackedRadius,
  stackTarget,
  standBody,
  throwPath,
  type FlightEnd,
  type SnowballPath,
  type SnowBody,
  type SnowObstacle,
  type SnowTarget,
} from '@psv/game-core';
import {
  groundHeight,
  ROLL_MAX_RADIUS,
  ROLL_MIN_RADIUS,
  SNOWMAN_MIN_RADIUS,
  SNOWMAN_REACH_M,
  SNOWMEN_MAX,
  SNOWMEN_PER_PLAYER,
  snowRounded,
  type MapDef,
  type ServerMessages,
  type SnowDropRejectReason,
  type SnowMessage,
  type SnowmanLook,
  type Vec2,
} from '@psv/shared';
import { mergeMakers, type SavedSnowman, type SnowmanMaker } from '../db/snowmen';
import { SnowmanState, type PlayerState, type RoomState } from './state';

export const SNOW_TICK_MS = 50;
/** 눈사람이 바뀐 뒤 저장하기까지. 그 사이의 변경은 한 번에 저장한다 */
const SAVE_DELAY_MS = 2_000;
const MAX_SNOW_HITS = 65_535;
// 굴리는 덩이는 이만큼(m) 커질 때마다 상태에 쓴다. 걸음마다 쓰면 모두에게 가는 패치가 늘고, 화면은 어차피 그 사이를 잇는다
const ROLL_STEP_M = 0.02;
// 마지막 이동이 서버에 늦게 닿을 수 있어 닿는 거리에 더해 주는 거리(m)
const REACH_SLACK = 0.5;

/** 컨트롤러가 방에 바라는 것. 방 밖(SQL·소켓)은 모른다. */
export interface SnowRoomPort {
  readonly state: RoomState;
  now(): number;
  /** false면 타이머가 돌아도 틱을 건너뛴다(테스트가 직접 돌린다) */
  autoTick(): boolean;
  /** 방에 있는 주민(재접속을 기다리는 자리 포함): 공개 id → 원본 playerId, 연결 여부, 마지막 점프 */
  readonly members: ReadonlyMap<
    string,
    { playerId: string; connected: boolean; jumpedAt: number; hopping: boolean }
  >;
  /** 주민의 몸이 있는 곳(앉아 있으면 그 자리) */
  bodyOf(player: PlayerState): Vec2;
  /** 앉아 있거나(맨바닥 포함) 씅질이를 데리고 있는지 */
  settled(player: PlayerState): boolean;
  /** 던지거나 굴리느라 손에 든 것을 놓을 때 */
  handsTaken(publicId: string): void;
  /** 눈사람이 됐을 때: 하던 일을 모두 놓는다 */
  froze(publicId: string): void;
  send<K extends keyof ServerMessages>(publicId: string, type: K, message: ServerMessages[K]): void;
  broadcast(message: SnowMessage): void;
}

/** 친구 마을의 눈사람을 방이 닫혀도 남기는 곳 */
export interface SnowmanStore {
  load(): SavedSnowman[];
  save(snowmen: readonly SavedSnowman[]): void;
}

interface Ball {
  id: number;
  from: string;
  path: SnowballPath;
  thrownAt: number;
  /** 여기까지(초) 맞은 사람이 있는지 봤다 */
  checkedSec: number;
  end: FlightEnd;
}

interface BodyTarget extends SnowTarget {
  /** 눈사람이면 '' */
  playerId: string;
}

/** 방 하나의 눈싸움과 눈사람. 규칙은 game-core가 정하고 여기서는 상태·방송·타이머·저장에 옮긴다 */
export class SnowController {
  readonly #port: SnowRoomPort;
  readonly #map: MapDef;
  readonly #store: SnowmanStore | null;
  readonly #obstacles: readonly SnowObstacle[];
  #balls: Ball[] = [];
  #nextBallId = 1;
  /** 눈이 묻었거나 막 풀린 주민. 공개 id → 몸 */
  readonly #bodies = new Map<string, SnowBody>();
  /** 눈사람 id → 만든 사람들(굴린 순서, 첫 번째가 처음 세운 사람). playerId가 비밀이라 상태와 따로 든다 */
  readonly #makers = new Map<string, SnowmanMaker[]>();
  /** 굴리고 있지만 아직 `roll`에 더하지 않은 걸음(m). 공개 id → 거리 */
  readonly #unrolled = new Map<string, number>();
  #wakeTimer: NodeJS.Timeout | undefined;
  #wakeAt = Infinity;
  #saveTimer: NodeJS.Timeout | undefined;

  constructor(port: SnowRoomPort, map: MapDef, store: SnowmanStore | null) {
    this.#port = port;
    this.#map = map;
    this.#store = store;
    this.#obstacles = snowObstacles(map);
    for (const { makers, balls, ...rest } of store?.load() ?? []) {
      // 저장한 뒤 맵이 바뀌어 막힌 자리의 것은 버린다
      if (!snowmanFits(map, rest, balls[0] ?? 0)) continue;
      const snowman = new SnowmanState();
      Object.assign(snowman, rest);
      snowman.balls.push(...balls);
      this.#makers.set(snowman.id, makers);
      port.state.snowmen.set(snowman.id, snowman);
      this.showMakers(snowman);
    }
  }

  // ---- 눈싸움 ----

  throwSnow(publicId: string, player: PlayerState, ry: number, lift: number): void {
    if (!this.handsFree(player) || player.roll > 0 || isWarm(this.#map, player)) return;
    const at = { x: player.x, z: player.z };
    const now = this.#port.now();
    // 뛰는 중이면 손도 그만큼 높다
    const up = jumpHeight(now - (this.#port.members.get(publicId)?.jumpedAt ?? -Infinity));
    const path = wirePath(throwPath({ ...at, y: groundHeight(this.#map, at) + up }, ry, lift));
    const ball: Ball = {
      id: this.#nextBallId++,
      from: publicId,
      path,
      thrownAt: now,
      checkedSec: 0,
      end: flightEnd(this.#map, this.#obstacles, at, path),
    };
    this.#balls.push(ball);
    this.#port.handsTaken(publicId);
    this.#port.broadcast({
      type: 'snowThrown',
      message: { id: ball.id, from: publicId, ...path },
    });
    this.wake();
  }

  /** 날아가는 눈덩이와 주민 몸의 눈을 지금 시각까지 옮긴다 */
  tick(): void {
    const now = this.#port.now();
    if (this.#balls.length > 0) {
      const targets = this.targets(now);
      this.#balls = this.#balls.filter((ball) => !this.fly(ball, targets, now));
    }
    for (const [publicId, body] of this.#bodies) this.setBody(publicId, body, now);
  }

  /** 터졌으면 true */
  private fly(ball: Ball, targets: readonly BodyTarget[], now: number): boolean {
    const flown = (now - ball.thrownAt) / 1000;
    const until = Math.min(flown, ball.end.t);
    const hit = firstSnowTarget(
      ball.path,
      ball.checkedSec,
      until,
      targets.filter((t) => t.playerId !== ball.from),
    );
    ball.checkedSec = Math.max(ball.checkedSec, until);
    if (!hit && flown < ball.end.t) return false;
    const target = hit?.target.playerId ?? '';
    const froze = target !== '' && this.hitPlayer(ball.from, target, now);
    // 땅·벽에 닿은 것은 화면도 같은 길로 스스로 터뜨린다. 손을 떠나지 못한 것(t = 0)은 화면이 모르니 알린다
    if (hit || ball.end.t === 0)
      this.#port.broadcast({
        type: 'snowHit',
        message: { id: ball.id, ...(hit?.at ?? ball.end.at), target, froze },
      });
    return true;
  }

  private targets(now: number): BodyTarget[] {
    const { members, state } = this.#port;
    const { players, snowmen } = state;
    const targets: BodyTarget[] = [];
    for (const [playerId, player] of players) {
      const { x, z } = this.#port.bodyOf(player);
      const body: BodyTarget = { playerId, x, z, r: SNOW_BODY_RADIUS, y0: 0, y1: 0 };
      const jump = members.get(playerId);
      standBody(
        body,
        groundHeight(this.#map, body),
        jump ? judgedJumpHeight(now - jump.jumpedAt, jump.hopping) : 0,
      );
      targets.push(body);
    }
    for (const snowman of snowmen.values())
      for (const part of snowmanTargets(snowman, groundHeight(this.#map, snowman)))
        targets.push({ playerId: '', ...part });
    return targets;
  }

  /** 맞은 주민에게 눈을 쌓는다. 이 한 방으로 눈사람이 됐으면 true */
  private hitPlayer(fromId: string, publicId: string, now: number): boolean {
    const player = this.#port.state.players.get(publicId);
    // 재접속을 기다리는 사람은 피할 수 없으니 맞아도 터지기만 한다
    if (!player || !this.#port.members.get(publicId)?.connected) return false;
    if (this.#port.settled(player) || isWarm(this.#map, player)) return false;
    const body = hitBody(this.#bodies.get(publicId) ?? DRY_BODY, now);
    if (!body) return false;
    this.setBody(publicId, body, now);
    const thrower = this.#port.state.players.get(fromId);
    if (thrower && thrower.snowHits < MAX_SNOW_HITS) thrower.snowHits += 1;
    if (player.frozen) {
      this.stopRolling(player);
      this.#port.froze(publicId);
    }
    return player.frozen;
  }

  private setBody(publicId: string, body: SnowBody, now: number): void {
    const player = this.#port.state.players.get(publicId);
    if (!player) return;
    const snowed = snowOn(body, now);
    const frozen = isFrozen(body, now);
    if (player.snowed !== snowed) player.snowed = snowed;
    if (player.frozen !== frozen) player.frozen = frozen;
    this.#bodies.set(publicId, settleBody(body, now));
  }

  /** 날아가는 눈덩이가 있으면 다음 틱에, 없으면 누군가의 눈이 녹거나 풀릴 때 깨어난다 */
  private wake(): void {
    const now = this.#port.now();
    const changes = [...this.#bodies.values()]
      .map((body) => nextBodyChange(body, now))
      .filter((at) => at !== null);
    if (this.#balls.length === 0 && changes.length === 0) return;
    const wait = this.#balls.length > 0 ? SNOW_TICK_MS : Math.min(...changes) - now;
    const at = now + Math.max(SNOW_TICK_MS, wait);
    // 먼저 잡아 둔 틱을 미루지 않는다: 여럿이 쉬지 않고 던지면 틱이 영영 오지 않는다
    if (this.#wakeTimer !== undefined && this.#wakeAt <= at) return;
    clearTimeout(this.#wakeTimer);
    this.#wakeAt = at;
    this.#wakeTimer = setTimeout(() => {
      this.#wakeTimer = undefined;
      if (this.#port.autoTick()) this.tick();
      this.wake();
    }, at - now);
  }

  /** 다음 틱을 기다리는 중인지 */
  get awake(): boolean {
    return this.#wakeTimer !== undefined;
  }

  // ---- 눈사람 ----

  startRolling(player: PlayerState): void {
    if (!this.handsFree(player) || player.chased || player.roll !== 0) return;
    player.roll = ROLL_MIN_RADIUS;
    this.#unrolled.delete(player.id);
    this.#port.handsTaken(player.id);
  }

  /** 앉거나 쫓기거나 씅질이를 데려가거나 얼면 굴리던 덩이는 사라진다 */
  stopRolling(player: PlayerState): void {
    if (player.roll !== 0) player.roll = 0;
  }

  /** 서버가 받아들인 이동만큼 덩이가 커지고, 따뜻한 자리에 들어가면 몸의 눈이 녹는다 */
  moved(publicId: string, player: PlayerState, walkedM: number): void {
    if (player.roll > 0) {
      const unrolled = (this.#unrolled.get(publicId) ?? 0) + walkedM;
      const radius = rolledRadius(player.roll, unrolled);
      const write = radius - player.roll >= ROLL_STEP_M || radius === ROLL_MAX_RADIUS;
      if (write && player.roll !== radius) player.roll = radius;
      this.#unrolled.set(publicId, write ? 0 : unrolled);
    }
    if (player.snowed > 0 && isWarm(this.#map, player)) this.dry(publicId);
  }

  /** 몸에 쌓인 눈을 녹인다 */
  dry(publicId: string): void {
    const body = this.#bodies.get(publicId);
    if (body) this.setBody(publicId, dryBody(body), this.#port.now());
  }

  /** 앞에 놓거나 곁의 눈사람에 쌓는다. 놓지 못하면 까닭을 알리고 계속 굴린다 */
  drop(publicId: string, player: PlayerState): void {
    const member = this.#port.members.get(publicId);
    if (!member || player.roll === 0) return;
    const rolled = rolledRadius(player.roll, this.#unrolled.get(publicId) ?? 0);
    const maker = { playerId: member.playerId, nickname: player.nickname };
    const { snowmen } = this.#port.state;
    const below = stackTarget(this.#map, snowmen.values(), player);
    if (below) {
      below.balls.push(stackedRadius([...below.balls], rolled));
      const makers = this.#makers.get(below.id) ?? [];
      if (!makers.some((m) => m.playerId === maker.playerId)) makers.push(maker);
      this.#makers.set(below.id, makers);
      this.showMakers(below);
    } else {
      const reject = (reason: SnowDropRejectReason) =>
        this.#port.send(publicId, 'dropRejected', { reason });
      if (rolled < SNOWMAN_MIN_RADIUS) return reject('TOO_SMALL');
      const mine = [...snowmen.values()].filter((s) => this.founderOf(s) === maker.playerId);
      const mineFull = mine.length >= SNOWMEN_PER_PLAYER;
      const full = mineFull || snowmen.size >= SNOWMEN_MAX;
      const melting = !full ? null : mineFull ? mine.find(isSingle) : this.meltable();
      if (melting === undefined) return reject(mineFull ? 'MINE_FULL' : 'FULL');
      const spot = dropSpot(this.#map, player, player.ry, rolled, snowmen.values());
      if (!spot) return reject('NO_SPOT');
      if (melting) this.melt(melting.id);
      const snowman = new SnowmanState();
      snowman.id = randomBytes(8).toString('hex');
      snowman.x = spot.x;
      snowman.z = spot.z;
      // 앞면이 만든 사람을 본다
      snowman.ry = Math.atan2(player.x - spot.x, player.z - spot.z);
      snowman.balls.push(rolled);
      this.#makers.set(snowman.id, [maker]);
      this.showMakers(snowman);
      snowmen.set(snowman.id, snowman);
    }
    player.roll = 0;
    this.saveSoon();
  }

  decorate(player: PlayerState, id: string, look: SnowmanLook): void {
    const snowman = this.reachable(player, id);
    if (!snowman || !canDecorate(snowman.balls)) return;
    Object.assign(snowman, look);
    this.saveSoon();
  }

  remove(publicId: string, player: PlayerState, id: string): void {
    if (!this.reachable(player, id)?.owners.includes(publicId)) return;
    this.melt(id);
    this.saveSoon();
  }

  /**
   * 방이 가득 찼을 때 녹일 것. 공개 채널은 치울 사람이 떠난 것부터, 그다음은 한 단짜리 가운데 오래된 것.
   * 있는 사람이 쌓은 것은 녹이지 않는다: 한 사람이 덩이를 계속 놓아 남의 것을 지울 수 있다
   */
  private meltable(): SnowmanState | undefined {
    const snowmen = [...this.#port.state.snowmen.values()];
    const here = new Set([...this.#port.members.values()].map((m) => m.playerId));
    const left = this.#store ? undefined : snowmen.find((s) => !here.has(this.founderOf(s)));
    return left ?? snowmen.find(isSingle);
  }

  private founderOf(snowman: SnowmanState): string {
    return this.#makers.get(snowman.id)?.[0]?.playerId ?? '';
  }

  private melt(id: string): void {
    this.#port.state.snowmen.delete(id);
    this.#makers.delete(id);
  }

  private reachable(player: PlayerState, id: string): SnowmanState | undefined {
    const snowman = this.#port.state.snowmen.get(id);
    if (!snowman || player.frozen) return undefined;
    const d = Math.hypot(snowman.x - player.x, snowman.z - player.z);
    return d <= SNOWMAN_REACH_M + REACH_SLACK ? snowman : undefined;
  }

  // ---- 사람 ----

  /** 들어오거나 나간 뒤: 치울 수 있는 사람 목록을 다시 맞춘다 */
  membersChanged(): void {
    for (const snowman of this.#port.state.snowmen.values()) this.showMakers(snowman);
  }

  playerLeft(publicId: string): void {
    this.#unrolled.delete(publicId);
    this.#bodies.delete(publicId);
    this.membersChanged();
  }

  renameMaker(playerId: string, nickname: string): void {
    this.updateMakers((makers) =>
      makers.map((m) => (m.playerId === playerId ? { playerId, nickname } : m)),
    );
  }

  mergePlayer(fromId: string, toId: string): void {
    this.updateMakers((makers) => mergeMakers(makers, fromId, toId));
  }

  private updateMakers(update: (makers: SnowmanMaker[]) => SnowmanMaker[]): void {
    for (const [id, makers] of this.#makers) {
      const next = update(makers);
      if (JSON.stringify(next) === JSON.stringify(makers)) continue;
      this.#makers.set(id, next);
      const snowman = this.#port.state.snowmen.get(id);
      if (snowman) this.showMakers(snowman);
      this.saveSoon();
    }
  }

  private showMakers(snowman: SnowmanState): void {
    const makers = this.#makers.get(snowman.id) ?? [];
    const owners = [...this.#port.members]
      .filter(([, member]) => member.playerId === makers[0]?.playerId)
      .map(([publicId]) => publicId);
    replaceAll(snowman.builders, [...new Set(makers.map((m) => m.nickname))]);
    replaceAll(snowman.owners, owners);
  }

  /** 얼지 않았고, 앉거나 씅질이를 데리고 있지 않은지 */
  private handsFree(player: PlayerState): boolean {
    return !player.frozen && !this.#port.settled(player);
  }

  // ---- 저장 ----

  private saveSoon(): void {
    if (!this.#store) return;
    this.#saveTimer ??= setTimeout(() => this.flush(), SAVE_DELAY_MS);
  }

  /** 미뤄 둔 저장을 지금 한다 */
  private flush(): void {
    if (this.#saveTimer === undefined) return;
    clearTimeout(this.#saveTimer);
    this.#saveTimer = undefined;
    const snowmen = [...this.#port.state.snowmen.values()].map((s) => ({
      id: s.id,
      x: s.x,
      z: s.z,
      ry: s.ry,
      balls: [...s.balls],
      face: s.face,
      hat: s.hat,
      scarf: s.scarf,
      arms: s.arms,
      makers: this.#makers.get(s.id) ?? [],
    }));
    try {
      this.#store?.save(snowmen);
    } catch (err) {
      console.error('눈사람 저장 실패', err);
    }
  }

  dispose(): void {
    clearTimeout(this.#wakeTimer);
    this.#wakeTimer = undefined;
    this.flush();
  }
}

/** 화면이 받는 값으로 반올림한 길: 서버도 이 길로 판정한다 */
const wirePath = ({ x, y, z, vx, vy, vz }: SnowballPath): SnowballPath => ({
  x: snowRounded(x),
  y: snowRounded(y),
  z: snowRounded(z),
  vx: snowRounded(vx),
  vy: snowRounded(vy),
  vz: snowRounded(vz),
});

const isSingle = ({ balls }: SnowmanState) => balls.length === 1;

/** 바뀐 때만 써서 패치를 줄인다 */
function replaceAll(list: SnowmanState['owners'], next: readonly string[]): void {
  if (list.length === next.length && next.every((v, i) => list[i] === v)) return;
  list.splice(0, list.length, ...next);
}
