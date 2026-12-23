import { coinReward } from '@psv/game-core';
import { describe, expect, it } from 'vitest';
import { createBot, type BotOptions } from './bots';
import { createCourse } from './course';
import { createFlee366Rules, daysOf, type Flee366Rules } from './rules';

/** 시드마다 한 판씩 실제 틱(16ms)으로 끝까지 돌린다. opts가 없으면 아무 입력도 하지 않는다 */
function play(seeds: number, opts?: BotOptions): Flee366Rules[] {
  return Array.from({ length: seeds }, (_, seed) => {
    const rules = createFlee366Rules(createCourse(seed));
    const bot = opts && createBot(rules, { ...opts, seed });
    while (!rules.state.over && rules.state.elapsedMs < 900_000) {
      bot?.();
      rules.step(16);
    }
    return rules;
  });
}

function report(name: string, games: readonly Flee366Rules[]) {
  const days = games.map((g) => daysOf(g.state)).sort((a, b) => a - b);
  const at = (p: number) => days[Math.min(days.length - 1, Math.floor(days.length * p))] ?? 0;
  const past366 = days.filter((d) => d >= 366).length / days.length;
  console.log(
    `${name}: 최소 ${at(0)}일 · 25% ${at(0.25)} · 중앙 ${at(0.5)} · 75% ${at(0.75)} · 최대 ${at(1)} · 366일 넘김 ${Math.round(past366 * 100)}%`,
  );
  return { median: at(0.5), max: at(1), past366 };
}

const HUMAN: BotOptions = { reactMs: 250, jitterMs: 100 };

describe('난이도(봇이 실제 틱으로 플레이)', () => {
  it('아무 입력이 없으면 시드 200개 모두 30초 안에 끝난다', () => {
    const { max } = report('무입력', play(200));
    expect(max).toBeLessThan(180);
  });

  it.each([
    ['완벽', {}],
    ['완벽(레인을 돌아다님)', { roam: true }],
    ['반응 250ms', HUMAN],
    ['반응 250ms(레인을 돌아다님)', { ...HUMAN, roam: true }],
    ['반응 350ms', { reactMs: 350, jitterMs: 130 }],
  ] satisfies [string, BotOptions][])(
    '%s 봇은 시드 100개 모두 한 번도 안 걸리고 367일을 넘긴 뒤 따라잡힌다',
    (name, opts) => {
      const games = play(100, opts);
      report(name, games);
      games.forEach(({ state }, seed) => {
        expect(state.hits, `seed ${seed}`).toBe(0);
        expect(state.miracle, `seed ${seed}`).toBe(true);
        expect(state.over, `seed ${seed}`).toBe('caught');
      });
    },
  );

  it('북어를 줍고 던지면 훨씬 오래 버티지만 언젠가는 붙잡힌다', () => {
    const plain = report('반응 250ms', play(50, HUMAN));
    const games = play(50, { ...HUMAN, throwBelow: 9 });
    const fed = report('반응 250ms + 북어', games);
    expect(fed.median).toBeGreaterThan(plain.median * 1.3);
    for (const { state } of games) expect(state.over).toBe('caught');
  });

  it('레인만 바꾸고 점프·슬라이드를 안 하면 100판 중 90판 넘게 366일 전에 끝난다', () => {
    const { past366 } = report('레인만', play(100, { reactMs: 250, lanesOnly: true }));
    expect(past366).toBeLessThan(0.1);
  });

  it('보상: 자주 놓치면 많아야 2개, 가끔 놓치면 2개 이상', () => {
    const casual = { reactMs: 300, jitterMs: 120, throwBelow: 9 };
    const beginner = report('30% 놓침', play(100, { ...casual, lapse: 0.3 }));
    const regular = report('10% 놓침', play(100, { ...casual, lapse: 0.1 }));
    expect(coinReward('flee366', beginner.median)).toBeLessThanOrEqual(2);
    expect(coinReward('flee366', regular.median)).toBeGreaterThanOrEqual(2);
    expect(regular.past366).toBeGreaterThan(0.1);
    expect(regular.past366).toBeLessThan(0.7);
  });
});
