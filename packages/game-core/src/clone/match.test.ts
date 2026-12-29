import { CLONE_MAPS, CLONE_TUNING, type CloneInput, type Vec2 } from '@psv/shared';
import { describe, expect, test } from 'vitest';
import { createRng } from '../rng';
import { canStand } from '../walk';
import { createCloneMatch, type CloneMatch, type CloneMatchEvent } from './match';
import { CLONE_STILL, cloneTicks, type CloneMotion } from './motion';
import { TEST_MAP } from './testMap';

const { tickMs, match: flow, move, punch, vanish, bugeo, clones } = CLONE_TUNING;
const STEP = (move.walkSpeed * tickMs) / 1000;
const EAST = Math.PI / 2;
const MIDDLE = { x: 18, z: 20 };

type Body = CloneMotion & { id: string };
const press = (input: Partial<CloneInput>): CloneInput => ({ ...CLONE_STILL, ...input });
const start = (players: string[], seed: string | number = 1, map = TEST_MAP) =>
  createCloneMatch({ map, players, random: createRng(seed) });
/** 테스트에서만 자리를 옮기거나 동작을 넣으려고 몸을 꺼낸다 */
const bodies = (m: CloneMatch) => m.cats as unknown as Body[];
const bodyOf = (m: CloneMatch, key: string) => {
  const { cat } = m.players.find((p) => p.key === key)!;
  return bodies(m).find((c) => c.id === cat)!;
};
const clonesOf = (m: CloneMatch) => bodies(m).filter((c) => !m.players.some((p) => p.cat === c.id));

function run(m: CloneMatch, ticks: number): CloneMatchEvent[] {
  return Array.from({ length: ticks }, () => [...m.step()]).flat();
}
const countdown = (m: CloneMatch) => run(m, -1 - m.tick);

/** 세기를 끝내고 분신을 keep마리만 남긴 판 */
function ready(players: string[], keep = 0, seed: string | number = 1) {
  const m = start(players, seed);
  countdown(m);
  for (const c of clonesOf(m).slice(keep)) Object.assign(c, { action: 'fade', left: 1 });
  run(m, 1);
  expect(clonesOf(m)).toHaveLength(keep);
  return m;
}
const place = (body: Body, at: Vec2, ry = EAST) => Object.assign(body, at, { ry });

function eatAt(m: CloneMatch, key: string, bowl: number): CloneMatchEvent[] {
  const { x, z } = TEST_MAP.bowls[bowl]!;
  place(bodyOf(m, key), { x: x + 0.5, z });
  m.input(key, press({ act: 'eat' }));
  return run(m, cloneTicks(bugeo.eatMs) + 1);
}
const types = (events: readonly CloneMatchEvent[]) => events.map((e) => e.type);

describe('시작 자리', () => {
  test.each([TEST_MAP, ...Object.values(CLONE_MAPS)])(
    '벽·그릇·서로에게서 떨어져 선다 ($name)',
    (map) => {
      const keys = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
      for (let seed = 0; seed < 20; seed++) {
        const m = start(keys, seed, map);
        expect(m.cats).toHaveLength(keys.length + clones.count);
        expect(new Set(m.cats.map((c) => c.id)).size).toBe(m.cats.length);
        m.cats.forEach((c, i) => {
          expect(canStand(map, c.x, c.z)).toBe(true);
          for (const b of map.bowls)
            expect(Math.hypot(b.x - c.x, b.z - c.z)).toBeGreaterThanOrEqual(clones.spawn.bowlApart);
          for (const { min, max } of map.noSpawn)
            expect(c.x >= min.x && c.x <= max.x && c.z >= min.z && c.z <= max.z).toBe(false);
          for (const o of m.cats.slice(i + 1))
            expect(Math.hypot(o.x - c.x, o.z - c.z)).toBeGreaterThanOrEqual(clones.spawn.apart);
        });
      }
    },
  );

  test('목록의 순서와 id 순서로 사람을 알 수 없고, 칸도 똑같다', () => {
    const seeds = 400;
    const total = clones.count + 3;
    const inList = Array<number>(total).fill(0);
    const byId = Array<number>(total).fill(0);
    for (let seed = 0; seed < seeds; seed++) {
      const m = start(['a', 'b', 'c'], seed);
      const sorted = m.cats.map((c) => c.id).sort();
      for (const { cat } of m.players) {
        inList[m.cats.findIndex((c) => c.id === cat)]!++;
        byId[sorted.indexOf(cat)]!++;
      }
      expect(new Set(m.cats.map((c) => Object.keys(c).join())).size).toBe(1);
    }
    const even = (seeds * 3) / total;
    for (const n of [...inList, ...byId]) {
      expect(n).toBeGreaterThan(even * 0.5);
      expect(n).toBeLessThan(even * 1.6);
    }
  });
});

describe('시작 세기', () => {
  test('세는 동안 아무도 움직이지 않고 동작은 버리며, 0에 누르던 쪽으로 걷는다', () => {
    const m = start(['a', 'b']);
    expect(m.tick).toBe(-cloneTicks(flow.countdownMs));
    const before = JSON.stringify(m.cats);
    m.input('a', press({ x: 1, act: 'punch' }));
    countdown(m);
    expect(m.tick).toBe(-1);
    expect(JSON.stringify(m.cats)).toBe(before);
    place(bodyOf(m, 'a'), MIDDLE);
    m.step();
    expect(m.tick).toBe(0);
    expect(bodyOf(m, 'a').action).toBe('walk');
  });
});

describe('입력', () => {
  test('방향은 이어지고, 동작은 한 틱에만 쓴다', () => {
    const m = ready(['a', 'b']);
    const a = place(bodyOf(m, 'a'), MIDDLE);
    m.input('a', press({ x: 1, act: 'loaf' }));
    run(m, 3);
    expect(a.x).toBeCloseTo(MIDDLE.x + STEP * 3);
    m.input('a', CLONE_STILL);
    run(m, 3);
    expect(a).toMatchObject({ action: 'idle' });
  });

  test('한 틱에 여럿이 오면 냥펀치가 먼저고, 없으면 마지막 것이다', () => {
    const m = ready(['a', 'b']);
    const a = place(bodyOf(m, 'a'), MIDDLE);
    for (const act of ['groom', 'loaf', null] as const) m.input('a', press({ act }));
    m.step();
    expect(a.action).toBe('loaf');
    for (const act of ['punch', 'groom', null] as const) m.input('a', press({ act }));
    m.step();
    expect(a.action).toBe('punch');
  });

  test('숫자가 아닌 방향은 멈춤으로 보고, 모르는 사람의 입력은 버린다', () => {
    const m = ready(['a', 'b']);
    const a = place(bodyOf(m, 'a'), MIDDLE);
    for (const x of [NaN, Infinity, -Infinity]) {
      m.input('a', press({ x, z: 1 }));
      m.input('없는 사람', press({ x: 1 }));
      m.step();
      expect(a).toMatchObject({ ...MIDDLE, action: 'idle' });
    }
  });
});

describe('냥펀치', () => {
  const near = (dx: number, dz = 0) => ({ x: MIDDLE.x + dx, z: MIDDLE.z + dz });

  test('앞에 있는 가장 가까운 한 마리만 맞는다', () => {
    const m = ready(['a', 'b', 'c', 'd']);
    place(bodyOf(m, 'a'), MIDDLE);
    place(bodyOf(m, 'b'), near(1));
    place(bodyOf(m, 'c'), near(0.7, 0.1));
    place(bodyOf(m, 'd'), near(-0.5));
    m.input('a', press({ act: 'punch' }));
    expect(m.step()).toEqual([{ type: 'out', key: 'c' }]);
    expect(bodyOf(m, 'c').action).toBe('reveal');
  });

  test('멀거나 옆이거나 벽 너머면 빗나가고, 휘두르는 것은 보인다', () => {
    const wide = punch.halfAngle + 0.1;
    const cases: [Vec2, Vec2][] = [
      [MIDDLE, near(punch.reach + 0.05)],
      [MIDDLE, near(Math.cos(wide), Math.sin(wide))],
    ];
    for (const [from, to] of cases) {
      const m = ready(['a', 'b']);
      const a = place(bodyOf(m, 'a'), from);
      place(bodyOf(m, 'b'), to);
      m.input('a', press({ act: 'punch' }));
      expect(m.step()).toEqual([]);
      expect(a.action).toBe('punch');
      run(m, cloneTicks(punch.swingMs));
      expect(a.action).toBe('idle');
    }
  });

  test('얇은 벽 너머는 닿지 않는다', () => {
    const wall = Math.floor(MIDDLE.x) + 1;
    const map = {
      ...TEST_MAP,
      cellSize: 0.5,
      widthCells: 80,
      depthCells: 60,
      blocked: Array.from({ length: 60 }, (_, z) =>
        Array.from({ length: 80 }, (_, x) =>
          x < 2 || z < 2 || x > 77 || z > 57 || (x === wall * 2 && z > 30) ? '#' : '.',
        ).join(''),
      ),
    };
    const m = start(['a', 'b'], 1, map);
    countdown(m);
    place(bodyOf(m, 'a'), { x: wall - 0.3, z: 20 });
    place(bodyOf(m, 'b'), { x: wall + 0.8, z: 20 });
    clonesOf(m).forEach((c) => Object.assign(c, { action: 'fade', left: 9 }));
    m.input('a', press({ act: 'punch' }));
    expect(m.step()).toEqual([]);
  });

  test('분신이 맞으면 때린 쪽을 보며 하악질하다 사라져 다시 나오지 않고, 때린 사람은 굳는다', () => {
    const m = ready(['a', 'b'], 2);
    const a = place(bodyOf(m, 'a'), MIDDLE);
    place(bodyOf(m, 'b'), { x: 5, z: 15 });
    const [hit, other] = clonesOf(m) as [Body, Body];
    place(other, { x: 34, z: 15 });
    place(hit, near(0.8));
    m.input('a', press({ act: 'punch' }));
    expect(m.step()).toEqual([]);
    expect(hit.action).toBe('hiss');
    expect(Math.abs(hit.ry)).toBeCloseTo(EAST, 0);
    expect(Math.sin(hit.ry)).toBeLessThan(0);
    const { x, z } = hit;
    let hissed = 0;
    const seen: string[] = [];
    for (let i = 0; i < cloneTicks(punch.swingMs + punch.stunMs) + 2; i++) {
      if (m.cats.some((c) => c.id === hit.id)) hissed++;
      seen.push(a.action);
      m.input('a', press({ x: -1 }));
      m.step();
    }
    expect(hit).toMatchObject({ x, z });
    expect(hissed).toBe(cloneTicks(vanish.cloneMs));
    expect(seen.filter((s) => s === 'stun')).toHaveLength(cloneTicks(punch.stunMs));
    expect(a.action).toBe('walk');
    expect(clonesOf(m).map((c) => c.id)).toEqual([other.id]);
  });

  test('꺼지는 중인 씅질이는 건너뛰고, 굳은 사람은 맞는다', () => {
    const m = ready(['a', 'b', 'c'], 1);
    place(bodyOf(m, 'a'), MIDDLE);
    const b = place(bodyOf(m, 'b'), near(1));
    place(bodyOf(m, 'c'), { x: 5, z: 15 });
    place(clonesOf(m)[0]!, near(0.5));
    Object.assign(clonesOf(m)[0]!, { action: 'hiss', left: 10 });
    Object.assign(b, { action: 'stun', left: 20 });
    m.input('a', press({ act: 'punch' }));
    expect(m.step()).toEqual([{ type: 'out', key: 'b' }]);
  });

  test('같은 틱에 서로 때리면 먼저 들어온 쪽이 이기고, 진 쪽의 냥펀치는 없던 일이다', () => {
    for (const [first, second] of [
      ['a', 'b'],
      ['b', 'a'],
    ] as const)
      for (let seed = 0; seed < 5; seed++) {
        const m = ready(['a', 'b'], 0, seed);
        place(bodyOf(m, 'a'), MIDDLE, EAST);
        place(bodyOf(m, 'b'), near(1), -EAST);
        m.input(first, press({ act: 'punch' }));
        m.input(second, press({ act: 'punch' }));
        expect(m.step()).toEqual([
          { type: 'out', key: second },
          { type: 'end', winner: first, way: 'last' },
        ]);
      }
  });

  test('맞은 사람이 같은 틱에 휘두른 것은 다른 사람에게도 닿지 않는다', () => {
    const m = ready(['a', 'b', 'c']);
    place(bodyOf(m, 'a'), MIDDLE);
    place(bodyOf(m, 'b'), near(1));
    place(bodyOf(m, 'c'), near(2));
    m.input('a', press({ act: 'punch' }));
    m.input('b', press({ act: 'punch' }));
    expect(m.step()).toEqual([{ type: 'out', key: 'b' }]);
  });
});

describe('북어', () => {
  test('그릇마다 한 번만 세고, 늦춘 뒤 누구인지 없이 어느 그릇인지만 알린다', () => {
    for (let seed = 0; seed < 10; seed++) {
      const m = ready(['a', 'b'], 0, seed);
      const ate = eatAt(m, 'a', 0);
      expect(ate).toEqual([{ type: 'ate', key: 'a' }]);
      const [min, max] = bugeo.noticeDelayMs;
      let waited = 0;
      let events: readonly CloneMatchEvent[] = [];
      while (events.length === 0 && waited <= cloneTicks(max)) {
        events = m.step();
        waited++;
      }
      expect(events).toEqual([{ type: 'bugeo', bowl: 0 }]);
      expect(waited).toBeGreaterThanOrEqual(cloneTicks(min));
      expect(waited).toBeLessThanOrEqual(cloneTicks(max));

      expect([...eatAt(m, 'a', 0), ...run(m, cloneTicks(max) + 1)]).toEqual([]);
      expect(m.players[0]!.eaten).toEqual([0]);
    }
  });

  test('먹다가 움직이면 세지 않는다', () => {
    const m = ready(['a', 'b']);
    place(bodyOf(m, 'a'), TEST_MAP.bowls[0]);
    m.input('a', press({ act: 'eat' }));
    run(m, cloneTicks(bugeo.eatMs) - 1);
    m.input('a', press({ x: 1 }));
    run(m, 2);
    m.input('a', CLONE_STILL);
    expect(run(m, cloneTicks(bugeo.eatMs))).toEqual([]);
    expect(m.players[0]!.eaten).toEqual([]);
  });

  test('네 번째를 먹는 순간 이기고, 밀린 알림은 뜨지 않는다', () => {
    const m = ready(['a', 'b', 'c']);
    for (const bowl of [2, 0, 3]) {
      eatAt(m, 'a', bowl);
      expect(bodyOf(m, 'a').eaten).toBe(m.players[0]!.eaten.length);
    }
    const events = eatAt(m, 'a', 1).filter((e) => e.type !== 'bugeo');
    expect(events).toEqual([
      { type: 'ate', key: 'a' },
      { type: 'end', winner: 'a', way: 'bugeo' },
    ]);
    expect(run(m, 100)).toEqual([]);
  });

  test('두 사람이 다른 그릇을 먹으면 그릇마다 알린다', () => {
    const m = ready(['a', 'b', 'c']);
    eatAt(m, 'a', 3);
    const events = [...eatAt(m, 'b', 1), ...run(m, cloneTicks(bugeo.noticeDelayMs[1]) + 1)];
    const bowls = events.flatMap((e) => (e.type === 'bugeo' ? [e.bowl] : []));
    expect(bowls.sort()).toEqual([1, 3]);
  });

  test('알림을 기다리는 사이 그 사람이 탈락해도 알림은 뜬다', () => {
    const m = ready(['a', 'b', 'c']);
    eatAt(m, 'a', 0);
    m.leave('a');
    expect(types(run(m, cloneTicks(bugeo.noticeDelayMs[1]) + 1))).toEqual(['out', 'bugeo']);
  });

  test('다 먹는 틱에 맞으면 먹지 못한 것이다', () => {
    const m = ready(['a', 'b', 'c']);
    const at = TEST_MAP.bowls[0];
    place(bodyOf(m, 'a'), at);
    m.input('a', press({ act: 'eat' }));
    run(m, cloneTicks(bugeo.eatMs));
    place(bodyOf(m, 'b'), { x: at.x - 0.8, z: at.z });
    m.input('b', press({ act: 'punch' }));
    expect(m.step()).toEqual([{ type: 'out', key: 'a' }]);
    expect(m.players[0]!.eaten).toEqual([]);
  });
});

describe('시간', () => {
  const every = cloneTicks(flow.dwindleEveryMs);
  const cleared = every * clones.count + cloneTicks(vanish.cloneMs);

  test('시작하고 30초마다 하나씩 꺼지고, 다 꺼지고 1분 뒤 북어를 더 먹은 사람이 이긴다', () => {
    const m = start(['a', 'b']);
    countdown(m);
    m.step();
    expect(types(eatAt(m, 'b', 0))).toContain('ate');
    expect(every * tickMs).toBeCloseTo(30_000, -2);
    run(m, every - 1 - m.tick);
    expect(m.cats.some((c) => c.action === 'fade')).toBe(false);
    for (let i = 1; i <= clones.count; i++) {
      m.step();
      expect(m.cats.filter((c) => c.action === 'fade')).toHaveLength(1);
      run(m, every - 1);
      expect(clonesOf(m)).toHaveLength(clones.count - i);
    }
    const events = run(m, 2 * cloneTicks(flow.lastCallMs));
    expect(events).toEqual([{ type: 'end', winner: 'b', way: 'timeout' }]);
  });

  test('북어 수가 같으면 무승부이고, 그 시각은 마지막 분신이 사라진 때부터 1분이다', () => {
    const m = start(['a', 'b']);
    countdown(m);
    let events: readonly CloneMatchEvent[] = [];
    while (events.length === 0) events = m.step();
    expect(events).toEqual([{ type: 'end', winner: null, way: 'draw' }]);
    expect(Math.abs(m.tick - cleared - cloneTicks(flow.lastCallMs))).toBeLessThanOrEqual(1);
  });

  test('분신을 일찍 다 없애도 그때부터 1분이다', () => {
    const m = ready(['a', 'b']);
    const from = m.tick;
    const events = run(m, cloneTicks(flow.lastCallMs) + 2);
    expect(events).toEqual([{ type: 'end', winner: null, way: 'draw' }]);
    expect(m.tick - from).toBeLessThan(every * clones.count);
  });

  test('탈락한 사람의 북어는 세지 않는다', () => {
    const m = ready(['a', 'b', 'c']);
    eatAt(m, 'a', 0);
    m.leave('a');
    expect(run(m, cloneTicks(flow.lastCallMs)).at(-1)).toEqual({
      type: 'end',
      winner: null,
      way: 'draw',
    });
  });
});

describe('이탈', () => {
  test('나가면 맞았을 때와 똑같은 시간 동안 드러난다', () => {
    const shown = [true, false].map((byPunch) => {
      const m = ready(['a', 'b', 'c']);
      place(bodyOf(m, 'a'), MIDDLE);
      const b = place(bodyOf(m, 'b'), { x: MIDDLE.x + 1, z: MIDDLE.z });
      if (byPunch) m.input('a', press({ act: 'punch' }));
      else m.leave('b');
      expect(m.step()).toEqual([{ type: 'out', key: 'b' }]);
      let ticks = 0;
      for (; m.cats.some((c) => c.id === b.id); ticks++) {
        expect(b.action).toBe('reveal');
        m.step();
      }
      return ticks;
    });
    expect(shown).toEqual(Array(2).fill(cloneTicks(vanish.residentMs)));
  });

  test('한 명만 남으면 바로 이긴다. 세는 중에도 그렇다', () => {
    const m = start(['a', 'b']);
    m.leave('a');
    expect(m.step()).toEqual([
      { type: 'out', key: 'a' },
      { type: 'end', winner: 'b', way: 'last' },
    ]);
  });

  test('한꺼번에 모두 나가면 기록 없이 끝난다', () => {
    const m = ready(['a', 'b', 'c']);
    for (const key of ['a', 'b', 'c', 'a']) m.leave(key);
    expect(types(m.step())).toEqual(['out', 'out', 'out', 'end']);
    expect(m.step()).toEqual([]);

    const last = ready(['a', 'b']);
    last.leave('a');
    last.leave('b');
    expect(last.step().at(-1)).toEqual({ type: 'end', winner: null, way: 'empty' });
  });

  test('나간 사람이 같은 틱에 때린 것은 없던 일이다', () => {
    const m = ready(['a', 'b']);
    place(bodyOf(m, 'a'), MIDDLE);
    place(bodyOf(m, 'b'), { x: MIDDLE.x + 1, z: MIDDLE.z });
    m.input('a', press({ act: 'punch' }));
    m.leave('a');
    expect(m.step().at(-1)).toEqual({ type: 'end', winner: 'b', way: 'last' });
  });

  test('끊겨 멈춤이 들어오면 그 자리에 서 있고 맞을 수 있다', () => {
    const m = ready(['a', 'b']);
    const b = place(bodyOf(m, 'b'), MIDDLE);
    m.input('b', press({ x: 1 }));
    run(m, 5);
    m.input('b', CLONE_STILL);
    run(m, 1);
    const { x, z } = b;
    run(m, 100);
    expect(b).toMatchObject({ x, z, action: 'idle' });
    place(bodyOf(m, 'a'), { x: x - 1, z });
    m.input('a', press({ act: 'punch' }));
    expect(m.step().at(-1)).toEqual({ type: 'end', winner: 'a', way: 'last' });
  });

  test('끝난 뒤에는 모두 멈추고 꺼지는 것만 마저 꺼진다', () => {
    const m = start(['a', 'b']);
    countdown(m);
    m.input('a', press({ x: 1 }));
    run(m, 50);
    m.leave('b');
    m.step();
    run(m, 1);
    const still = m.cats.map(({ x, z }) => [x, z]);
    m.input('a', press({ x: 1, act: 'punch' }));
    m.leave('a');
    expect(run(m, cloneTicks(vanish.residentMs) - 2)).toEqual([]);
    expect(m.cats.map(({ x, z }) => [x, z])).toEqual(still);
    expect(m.cats.some((c) => c.action === 'walk')).toBe(false);
    m.step();
    expect(m.cats).toHaveLength(clones.count + 1);
  });
});

describe('사람과 분신의 걸음', () => {
  test('분신이 걸은 대로 사람이 누르면 자취가 똑같다', () => {
    const m = ready(['a', 'b'], 1);
    const a = bodyOf(m, 'a');
    const clone = clonesOf(m)[0]!;
    place(bodyOf(m, 'b'), { x: 5, z: 15 });
    let walked = 0;
    for (let t = 0; t < 600; t++) {
      // 분신이 한 틱 걸은 것을 보고, 사람을 같은 출발 자리에 세워 같은 쪽을 살짝 누르게 한다
      const from = { x: clone.x, z: clone.z, ry: clone.ry, dir: clone.dir };
      m.input('a', CLONE_STILL);
      m.step();
      // 벽에 미끄러진 틱은 민 방향을 되짚을 수 없어 뺀다
      const dist = Math.hypot(clone.x - from.x, clone.z - from.z);
      if (clone.action !== 'walk' || dist < STEP - 1e-9) continue;
      walked++;
      Object.assign(a, from, { action: 'idle', left: 0 });
      m.input('a', press({ x: (clone.x - from.x) / 2, z: (clone.z - from.z) / 2 }));
      const { x, z, ry } = clone;
      m.step();
      expect(Math.hypot(a.x - x, a.z - z)).toBeLessThan(1e-9);
      expect(a.ry).toBeCloseTo(ry, 9);
    }
    expect(walked).toBeGreaterThan(50);
  });

  test.each(Object.values(CLONE_MAPS))('걷는 틱마다 간 거리가 같다 ($name)', (map) => {
    const keys = ['a', 'b', 'c'];
    const m = start(keys, 7, map);
    countdown(m);
    const hands = createRng('손');
    const full = { human: 0, clone: 0 };
    let slid = 0;
    let fastest = 0;
    const humans = new Set(m.players.map((p) => p.cat));
    for (let t = 0; t < 3000; t++) {
      for (const key of keys)
        if (hands() < 0.08) {
          const angle = hands() * Math.PI * 2;
          const push = hands();
          m.input(key, press({ x: Math.sin(angle) * push, z: Math.cos(angle) * push }));
        }
      const before = new Map(m.cats.map((c) => [c.id, { ...c }]));
      m.step();
      for (const c of m.cats) {
        const p = before.get(c.id)!;
        if (c.action !== 'walk') continue;
        const dist = Math.hypot(c.x - p.x, c.z - p.z);
        const kind = humans.has(c.id) ? 'human' : 'clone';
        fastest = Math.max(fastest, dist);
        if (Math.abs(dist - STEP) < 1e-9) full[kind]++;
        else if (kind === 'clone') slid++;
      }
    }
    // 벽에 미끄러진 틱만 느리고, 분신은 거의 미끄러지지 않는다
    expect(fastest).toBeCloseTo(STEP, 9);
    expect(full.human).toBeGreaterThan(1000);
    expect(full.clone).toBeGreaterThan(1000);
    expect(slid / full.clone).toBeLessThan(0.001);
  });
});

describe('여러 판을 끝까지', () => {
  test.each(Object.values(CLONE_MAPS))(
    '아무렇게나 눌러도 규칙이 깨지지 않고 반드시 끝난다 ($name)',
    (map) => {
      const ways = new Set<string>();
      const latest =
        cloneTicks(flow.dwindleEveryMs) * clones.count +
        cloneTicks(flow.lastCallMs) +
        cloneTicks(vanish.cloneMs) +
        // 마지막 분신이 빠진 것은 다음 틱에 본다
        1;
      for (let seed = 0; seed < 12; seed++) {
        const keys = ['a', 'b', 'c', 'd', 'e'].slice(0, 2 + (seed % 4));
        const m = start(keys, `판${seed}`, map);
        const hands = createRng(`손${seed}`);
        const outs = new Set<string>();
        let end: CloneMatchEvent | null = null;
        let count = m.cats.length;
        while (!end) {
          for (const key of keys)
            if (hands() < 0.1)
              m.input(key, {
                x: hands() * 2 - 1,
                z: hands() * 2 - 1,
                run: hands() < 0.2,
                act: hands() < 0.01 * seed ? 'punch' : null,
              });
          if (hands() < 0.00005) m.leave(keys[Math.floor(hands() * keys.length)]!);
          for (const e of m.step()) {
            expect(end).toBeNull();
            if (e.type === 'out') {
              expect(outs.has(e.key)).toBe(false);
              outs.add(e.key);
            }
            if (e.type === 'end') end = e;
          }
          if (m.cats.length > count) throw new Error(`${seed}판 ${m.tick}틱: 씅질이가 늘었다`);
          count = m.cats.length;
          for (const c of m.cats)
            if (!canStand(map, c.x, c.z) || !Number.isFinite(c.ry))
              throw new Error(`${seed}판 ${m.tick}틱: 벽에 들어갔다`);
          if (m.tick > latest) throw new Error(`${seed}판이 끝나지 않는다`);
        }
        if (end.type !== 'end') throw new Error('끝나지 않았다');
        ways.add(end.way);
        expect(
          m.players
            .filter((p) => p.out)
            .map((p) => p.key)
            .sort(),
        ).toEqual([...outs].sort());
        if (end.winner) expect(outs.has(end.winner)).toBe(false);
        if (end.way === 'last') expect(outs.size).toBe(keys.length - 1);
      }
      expect(ways.size).toBeGreaterThan(1);
    },
  );
});
