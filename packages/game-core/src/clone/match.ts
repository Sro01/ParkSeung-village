import { CLONE_TUNING } from '@psv/shared';
import type { CloneCatView, CloneInput, CloneMapDef, CloneResultWay } from '@psv/shared';
import { rayClear } from '../pathfinding';
import { PLAYER_RADIUS, wrapAngle } from '../walk';
import { createCloneAi } from './ai';
import {
  CLONE_STILL,
  cloneBowlNear,
  cloneTicks,
  createCloneMotion,
  stepCloneMotion,
  type CloneMotion,
} from './motion';
import { createCloneNav, distance, pickCloneSpots, shuffle } from './nav';

/** 판에 나온 사람 한 명 */
export interface ClonePlayer {
  /** 부르는 쪽이 정한 이름(서버의 세션 id) */
  readonly key: string;
  /** 이 사람의 씅질이 id */
  readonly cat: string;
  /** 먹은 그릇 번호 */
  readonly eaten: readonly number[];
  readonly out: boolean;
}

export type CloneMatchEvent =
  /** 탈락: 맞았거나 나갔다. 둘은 똑같이 보인다 */
  | { type: 'out'; key: string }
  /** 새 그릇을 다 먹었다(본인에게만 알린다. 이미 먹은 그릇이면 일어나지 않는다) */
  | { type: 'ate'; key: string }
  /** 모두에게 "누군가 북어를 챙겼다!"를 지금 띄운다. 늦추는 시간은 규칙이 이미 셌다 */
  | { type: 'bugeo' }
  /** 판이 끝났다. empty = 남은 사람이 한꺼번에 모두 나가 기록 없이 끝남 */
  | { type: 'end'; winner: string | null; way: CloneResultWay | 'empty' };

export interface CloneMatchOptions {
  map: CloneMapDef;
  /** 사람들의 key. 서로 다르다 */
  players: readonly string[];
  /**
   * 자리·순서·씅질이 id·분신의 행동이 모두 여기서 나온다.
   * `createRng`는 씨앗이 32비트라 밖에 보이는 값으로 되짚을 수 있으므로 서버는 암호학적 난수를 넣는다(시드 난수는 테스트용)
   */
  random: () => number;
}

/** 한 판. 시계를 보지 않고 `step` 한 번에 `CLONE_TUNING.tickMs`만큼 흐른다 */
export interface CloneMatch {
  /** 마지막으로 계산한 틱. 시작을 세는 동안은 음수, 0부터 움직인다 */
  readonly tick: number;
  /**
   * 화면에 있는 씅질이 전부. 사람과 분신이 섞여 있고 순서도 무작위다.
   * 공개 상태는 이 순서 그대로, `CloneCatView`의 칸만 옮긴다. 다 꺼진 씅질이는 빠진다
   */
  readonly cats: readonly Readonly<CloneCatView>[];
  /** 나온 사람 모두(탈락한 사람 포함) */
  readonly players: readonly ClonePlayer[];
  /**
   * 다음 `step`부터 쓸 입력. 방향·달리기는 새 입력이 올 때까지 이어진다.
   * act는 다음 `step` 한 번에만 넘기고, 먹혔든 아니든 지운다. 시작을 세는 동안의 act는 버린다.
   * 한 틱에 여럿이 오면 punch가 먼저고, 없으면 마지막 것이다(null은 앞의 act를 지우지 않는다).
   * 같은 틱의 냥펀치끼리는 들어온 순서대로 판정한다
   */
  input(key: string, input: CloneInput): void;
  /** 스스로 나갔거나 재접속 유예가 끝났다. 탈락은 다음 `step`의 out 이벤트로 나온다 */
  leave(key: string): void;
  /** 한 틱 진행하고 그동안 일어난 일을 순서대로 돌려준다. end 뒤에는 모두 손을 뗀 채 하던 동작을 마치고, 더는 아무 일도 일어나지 않는다 */
  step(): readonly CloneMatchEvent[];
}

const { match, punch, vanish, bugeo, clones } = CLONE_TUNING;

interface Cat extends CloneMotion {
  id: string;
}

interface Player extends ClonePlayer {
  body: Cat;
  eaten: number[];
  out: boolean;
  /** 지금 누르고 있는 것. act는 다음 한 틱에만 쓴다 */
  held: CloneInput;
  /** 이번 틱의 냥펀치가 들어온 차례 */
  order: number;
}

/** 홀로그램이 꺼지는 중이다. 맞지도 움직이지도 않는다 */
const vanishing = ({ action }: CloneMotion) =>
  action === 'hiss' || action === 'fade' || action === 'reveal';

/** 다 꺼졌다 */
const gone = (m: CloneMotion) => vanishing(m) && m.left <= 0;

/** 냥펀치가 닿는 가장 가까운 씅질이. 벽 너머와 꺼지는 중인 씅질이는 건너뛴다 */
function punchTarget(map: CloneMapDef, from: Cat, cats: readonly Cat[]): Cat | null {
  let best: Cat | null = null;
  let bestDist: number = punch.reach;
  for (const c of cats) {
    const dist = distance(from, c);
    if (c === from || dist > bestDist || vanishing(c)) continue;
    // 몸이 겹쳤으면 방향을 따지지 않는다
    const off = wrapAngle(Math.atan2(c.x - from.x, c.z - from.z) - from.ry);
    if (dist > PLAYER_RADIUS && Math.abs(off) > punch.halfAngle) continue;
    if (!rayClear(map, from.x, from.z, c.x, c.z)) continue;
    best = c;
    bestDist = dist;
  }
  return best;
}

export function createCloneMatch({ map, players: keys, random }: CloneMatchOptions): CloneMatch {
  const nav = createCloneNav(map);
  let tick = -cloneTicks(match.countdownMs);
  let ended = false;
  let events: CloneMatchEvent[] = [];
  let punches = 0;
  let pathTaken = false;
  /** 늦춰 둔 북어 알림이 뜰 틱 */
  let notices: number[] = [];
  let leaving: string[] = [];
  /** 분신이 모두 사라진 틱 */
  let clearedAt: number | null = null;

  const ids = new Set<string>();
  while (ids.size < keys.length + clones.count)
    ids.add(
      Math.floor(random() * 2 ** 32)
        .toString(16)
        .padStart(8, '0'),
    );
  const spots = pickCloneSpots(map, nav, ids.size, clones.spawn, random);
  const cats = [...ids].map((id, i): Cat => ({
    id,
    ...createCloneMotion(spots[i]!, (random() * 2 - 1) * Math.PI),
  }));

  // 자리는 이미 무작위라 앞에서부터 보며 서로 떨어진 것을 사람에게 준다. 없으면 가장 떨어진 것
  const bodies: Cat[] = [];
  const gap = (c: Cat) => Math.min(...bodies.map((b) => distance(b, c)));
  while (bodies.length < keys.length) {
    const free = cats.filter((c) => !bodies.includes(c));
    bodies.push(
      free.find((c) => gap(c) >= clones.spawn.playersApart) ??
        free.reduce((a, b) => (gap(b) > gap(a) ? b : a)),
    );
  }
  shuffle(cats, random);

  const players = keys.map((key, i): Player => {
    const body = bodies[i]!;
    return { key, cat: body.id, body, eaten: [], out: false, held: CLONE_STILL, order: 0 };
  });
  const world = {
    map,
    nav,
    cats,
    takePath() {
      if (pathTaken) return false;
      pathTaken = true;
      return true;
    },
  };
  /** 아직 목록에 있는 분신 */
  let herd = cats.filter((c) => !bodies.includes(c));

  const playerOf = new Map(players.map((p) => [p.body, p]));
  const aiOf = new Map(herd.map((c) => [c, createCloneAi(world, random)]));
  const alive = () => players.filter((p) => !p.out);

  function fadeOut(body: Cat, action: 'hiss' | 'fade' | 'reveal'): void {
    body.action = action;
    body.left = cloneTicks(action === 'reveal' ? vanish.residentMs : vanish.cloneMs);
  }

  function eliminate(player: Player): void {
    player.out = true;
    fadeOut(player.body, 'reveal');
    events.push({ type: 'out', key: player.key });
  }

  function end(winner: Player | null, way: CloneResultWay | 'empty'): void {
    ended = true;
    events.push({ type: 'end', winner: winner?.key ?? null, way });
  }

  /** 남은 사람이 한 명이면 이기고, 아무도 없으면 기록 없이 끝난다 */
  function checkLast(): void {
    const left = alive();
    if (left.length <= 1) end(left[0] ?? null, left[0] ? 'last' : 'empty');
  }

  function land(attacker: Player): void {
    if (attacker.out) return;
    const target = punchTarget(map, attacker.body, cats);
    if (!target) return;
    const victim = playerOf.get(target);
    if (victim) {
      eliminate(victim);
      return;
    }
    fadeOut(target, 'hiss');
    if (distance(target, attacker.body) > 0)
      target.ry = Math.atan2(attacker.body.x - target.x, attacker.body.z - target.z);
    attacker.body.willStun = true;
  }

  function finishBowl(player: Player): void {
    const bowl = cloneBowlNear(map, player.body);
    if (bowl === null || player.eaten.includes(bowl)) return;
    player.eaten.push(bowl);
    player.body.eaten = player.eaten.length;
    events.push({ type: 'ate', key: player.key });
    if (player.eaten.length === map.bowls.length) {
      end(player, 'bugeo');
      return;
    }
    const [min, max] = bugeo.noticeDelayMs;
    notices.push(tick + cloneTicks(min + random() * (max - min)));
  }

  /** 시간이 다 됐다: 북어를 가장 많이 챙긴 한 사람이 이긴다 */
  function judge(): void {
    const left = alive();
    const most = Math.max(...left.map((p) => p.eaten.length));
    const best = left.filter((p) => p.eaten.length === most);
    if (best.length === 1) end(best[0]!, 'timeout');
    else end(null, 'draw');
  }

  /** 모두를 목록 순서대로 한 틱 움직이고, 휘두른 사람과 다 먹은 사람을 돌려준다 */
  function moveAll(): { swung: Player[]; ate: Player[] } {
    const swung: Player[] = [];
    const ate: Player[] = [];
    pathTaken = false;
    for (const body of cats) {
      const player = playerOf.get(body);
      // 시작을 세는 동안에도 나간 사람의 홀로그램은 꺼진다
      if (tick < 0 && !vanishing(body)) continue;
      let input = CLONE_STILL;
      if (!ended && !vanishing(body)) input = player?.held ?? aiOf.get(body)?.think(body) ?? input;
      const done = stepCloneMotion(map, body, input);
      if (!player) continue;
      if (player.held.act) player.held = { ...player.held, act: null };
      if (done === 'punch') swung.push(player);
      if (done === 'ate') ate.push(player);
    }
    return { swung, ate };
  }

  function rules({ swung, ate }: ReturnType<typeof moveAll>): void {
    swung.sort((a, b) => a.order - b.order).forEach(land);
    checkLast();
    // 다 먹는 틱에 맞은 사람은 먹지 못한 것이다
    for (const player of ate) if (!ended && !player.out) finishBowl(player);
    if (ended) return;

    const due = notices.filter((at) => at <= tick);
    notices = notices.filter((at) => at > tick);
    due.forEach(() => events.push({ type: 'bugeo' }));

    const since = tick - cloneTicks(match.dwindleAfterMs);
    if (since >= 0 && since % cloneTicks(match.dwindleEveryMs) === 0) {
      const standing = herd.filter((c) => !vanishing(c));
      const next = standing[Math.floor(random() * standing.length)];
      if (next) fadeOut(next, 'fade');
    }
    if (herd.length === 0) clearedAt ??= tick;
    if (clearedAt !== null && tick - clearedAt >= cloneTicks(match.lastCallMs)) judge();
  }

  return {
    get tick() {
      return tick;
    },
    cats,
    players,
    input(key, input) {
      const player = players.find((p) => p.key === key);
      if (!player || player.out || ended) return;
      const { x, z } = input;
      const still = !(Math.hypot(x, z) < Infinity);
      let act = tick < 0 ? null : input.act;
      if (player.held.act === 'punch') act = 'punch';
      else if (act === 'punch') player.order = ++punches;
      player.held = {
        x: still ? 0 : x,
        z: still ? 0 : z,
        run: input.run,
        act: act ?? player.held.act,
      };
    },
    leave(key) {
      leaving.push(key);
    },
    step() {
      events = [];
      tick++;
      const moved = moveAll();
      if (!ended) {
        // 나간 사람부터 뺀다. 같은 틱에 때리거나 다 먹었어도 이미 없는 사람이 이기지 않게
        for (const key of leaving) {
          const player = players.find((p) => p.key === key);
          if (player && !player.out) eliminate(player);
        }
        checkLast();
      }
      leaving = [];
      if (!ended && tick >= 0) rules(moved);
      for (let i = cats.length - 1; i >= 0; i--) if (gone(cats[i]!)) cats.splice(i, 1);
      herd = herd.filter((c) => !gone(c));
      return events;
    },
  };
}
