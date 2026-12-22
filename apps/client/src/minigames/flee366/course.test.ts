import { flee366Days } from '@psv/game-core';
import { FLEE_DAYS_PER_SEC } from '@psv/shared';
import { describe, expect, it } from 'vitest';
import { createBot } from './bots';
import {
  FIRST_ROW_SEC,
  LANES,
  LANE_WIDTH,
  MIRACLE_DAYS,
  REST_MIN_SEC,
  baseSpeed,
  canPass,
  createCourse,
  distanceAt,
  laneX,
  obstacleX,
  restSec,
  standableLanes,
  type Row,
} from './course';
import { PATTERNS, mirrorPattern } from './patterns';
import { GAP_CAP, createFlee366Rules } from './rules';

/** 한 번도 안 걸렸을 때 그 거리에 닿는 시각(초) */
function secAt(d: number): number {
  let lo = 0;
  let hi = 1000;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (distanceAt(mid) < d) lo = mid;
    else hi = mid;
  }
  return lo;
}

describe('속도와 쉬는 시간', () => {
  it('속도는 시간에 따라 늘고, 367일째부터 한 단계 더 빨라진 뒤 멈춘다', () => {
    expect(baseSpeed(0)).toBeLessThan(baseSpeed(30));
    const miracle = MIRACLE_DAYS / FLEE_DAYS_PER_SEC;
    const before = baseSpeed(miracle) - baseSpeed(miracle - 10);
    const after = baseSpeed(miracle + 10) - baseSpeed(miracle);
    expect(after).toBeGreaterThan(before * 2);
    expect(baseSpeed(1000)).toBe(baseSpeed(500));
  });

  it('distanceAt은 속도의 합과 같다(두 구간의 꺾이는 점을 모두 지나서)', () => {
    let d = 0;
    for (let sec = 0; sec < 120; sec += 0.001) d += baseSpeed(sec) * 0.001;
    expect(distanceAt(120)).toBeCloseTo(d, 0);
  });

  it('패턴 사이 쉬는 시간은 줄어들되 하한이 있다', () => {
    expect(restSec(0)).toBeGreaterThan(restSec(30));
    expect(restSec(1e6)).toBe(REST_MIN_SEC);
  });
});

describe('패턴 목록', () => {
  it('id가 겹치지 않고, 처음부터 나오는 것과 366일 뒤에만 나오는 것이 있다', () => {
    expect(new Set(PATTERNS.map((p) => p.id)).size).toBe(PATTERNS.length);
    expect(PATTERNS.filter((p) => p.minDays === 0).length).toBeGreaterThanOrEqual(3);
    expect(PATTERNS.filter((p) => p.minDays >= 366).length).toBeGreaterThanOrEqual(2);
  });

  it.each(PATTERNS.map((p) => [p.id, p] as const))(
    '%s: 어느 레인에서 와도 한 칸 이동이나 동작 하나로 지난다(좌우 뒤집기 포함)',
    (_, pattern) => {
      for (const p of [pattern, mirrorPattern(pattern)]) {
        let from = [...LANES];
        for (const [i, row] of p.rows.entries()) {
          expect(canPass(from, row.lanes), `${i}번째 줄`).toBe(true);
          expect(row.lanes.some((k) => k !== null)).toBe(true);
          expect(row.after === undefined).toBe(i === 0);
          const to = row.lanes.indexOf('bike');
          expect(row.bikeFrom === undefined).toBe(to < 0);
          if (row.bikeFrom !== undefined) {
            expect(Math.abs(row.bikeFrom - to)).toBe(1);
            expect(row.lanes[row.bikeFrom]).toBeNull();
          }
          const next = p.rows[i + 1];
          if (row.bugeo !== undefined && next)
            expect(standableLanes(next.lanes)).toContain(row.bugeo);
          from = standableLanes(row.lanes);
        }
      }
    },
  );

  it.each(PATTERNS.map((p) => [p.id, p] as const))(
    '%s: 이 패턴만 이어 나와도 반응 250ms 주민이 처음부터 최고 속도까지 한 번도 안 걸린다',
    (_, pattern) => {
      for (let seed = 0; seed < 4; seed++) {
        const rules = createFlee366Rules(createCourse(seed, [pattern]));
        const bot = createBot(rules, { reactMs: 250, jitterMs: 100, roam: true, seed });
        while (rules.state.elapsedMs < 110_000 && rules.state.hits === 0) {
          // 따라잡혀 끝나지 않게 거리를 채워 두고 장애물만 본다
          (rules.state as { gap: number }).gap = GAP_CAP;
          bot();
          rules.step(16);
        }
        expect(rules.state.hits, `seed ${seed} ${rules.state.elapsedMs}ms`).toBe(0);
      }
    },
  );
});

describe('코스 생성', () => {
  it('같은 시드는 같은 코스, 다른 시드는 다른 코스', () => {
    const [a, b, c] = ['abc', 'abc', 'abd'].map((seed) => {
      const course = createCourse(seed);
      course.ensure(2000);
      return course;
    });
    expect(a?.rows).toEqual(b?.rows);
    expect(a?.pickups).toEqual(b?.pickups);
    expect(c?.rows.map((r) => r.kinds)).not.toEqual(a?.rows.map((r) => r.kinds));
  });

  it('나눠서 만들어도 한 번에 만든 것과 같다', () => {
    const split = createCourse(7);
    for (let d = 100; d <= 2000; d += 137) split.ensure(d);
    const whole = createCourse(7);
    whole.ensure(2000);
    const n = Math.min(split.rows.length, whole.rows.length);
    expect(n).toBeGreaterThan(50);
    expect(split.rows.slice(0, n)).toEqual(whole.rows.slice(0, n));
  });

  it('첫 장애물은 5초 안에 오고, 60초까지 줄 사이가 3초를 넘지 않는다', () => {
    for (let seed = 0; seed < 100; seed++) {
      const course = createCourse(seed);
      course.ensure(distanceAt(62));
      const secs = course.rows.map((r) => secAt(r.d));
      expect(secs[0]).toBeCloseTo(FIRST_ROW_SEC, 3);
      expect(secs[0]).toBeLessThan(5);
      secs.forEach((s, i) => {
        if (i > 0 && s < 60) expect(s - (secs[i - 1] ?? 0), `seed ${seed}`).toBeLessThan(3);
      });
    }
  });

  it('시드 400개 × 4000m: 앞줄을 어디서 지났든 한 칸 이동이나 동작 하나로 다음 줄을 지난다', () => {
    for (let seed = 0; seed < 400; seed++) {
      const course = createCourse(seed);
      course.ensure(4000);
      let from = [...LANES];
      const stuck = course.rows.findIndex((row) => {
        const ok = canPass(from, row.kinds);
        from = standableLanes(row.kinds);
        return !ok || from.length === 0;
      });
      expect(stuck, `seed ${seed}`).toBe(-1);
    }
  });

  it('366일 뒤 묶음은 366일 전에 나오지 않고, 넘기면 바로 섞인다', () => {
    const late = PATTERNS.filter((p) => p.minDays >= 366);
    // 줄에는 패턴 id가 없으니 366일 뒤 묶음에만 있는 가장 촘촘한 간격으로 알아본다
    const quick = Math.min(...late.flatMap((p) => p.rows.map((r) => r.after ?? 9)));
    const early = Math.min(
      ...PATTERNS.filter((p) => p.minDays < 366).flatMap((p) => p.rows.map((r) => r.after ?? 9)),
    );
    expect(quick).toBeLessThan(early);
    let after = 0;
    for (let seed = 0; seed < 50; seed++) {
      const course = createCourse(seed);
      course.ensure(distanceAt(90));
      const secs = course.rows.map((r) => secAt(r.d));
      secs.forEach((s, i) => {
        const prev = secs[i - 1];
        if (prev === undefined || s - prev > quick + 0.01) return;
        expect(flee366Days(prev * 1000), `seed ${seed}`).toBeGreaterThanOrEqual(366);
        after++;
      });
    }
    expect(after).toBeGreaterThan(50);
  });

  it('북어는 다음 줄을 지날 수 있는 레인에, 두 줄 사이에 놓이고 드물게 나온다', () => {
    let pickups = 0;
    for (let seed = 0; seed < 100; seed++) {
      const course = createCourse(seed);
      course.ensure(distanceAt(120));
      for (const p of course.pickups) {
        pickups++;
        const next = course.rows.find((r) => r.d > p.d);
        expect(next && standableLanes(next.kinds)).toContain(p.lane);
      }
    }
    // 2분에 평균 한 자릿수
    expect(pickups / 100).toBeGreaterThan(4);
    expect(pickups / 100).toBeLessThan(15);
  });
});

describe('건너오는 자전거', () => {
  const row: Row = {
    d: 30,
    kinds: [null, 'bike', null],
    hit: [false, false, false],
    moving: { from: 0, to: 1, startD: 10, endD: 20 },
  };

  it('다가가면 옆 레인에서 제자리로 부드럽게 옮겨 간다', () => {
    expect(obstacleX(row, 1, 0)).toBe(laneX(0));
    expect(obstacleX(row, 1, 10)).toBe(laneX(0));
    expect(obstacleX(row, 1, 15)).toBeCloseTo(-LANE_WIDTH / 2);
    expect(obstacleX(row, 1, 20)).toBe(laneX(1));
    expect(obstacleX(row, 1, 30)).toBe(laneX(1));
  });

  it('코스의 자전거는 주민이 닿기 0.5초 전에는 다 건너와 있다', () => {
    let bikes = 0;
    for (let seed = 0; seed < 50; seed++) {
      const course = createCourse(seed);
      course.ensure(distanceAt(100));
      for (const r of course.rows) {
        if (!r.moving) continue;
        bikes++;
        expect(r.kinds[r.moving.to]).toBe('bike');
        expect(secAt(r.d) - secAt(r.moving.endD)).toBeGreaterThan(0.5);
        expect(secAt(r.d) - secAt(r.moving.startD)).toBeGreaterThan(1);
      }
    }
    expect(bikes).toBeGreaterThan(50);
  });
});
