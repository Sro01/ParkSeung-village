import { describe, expect, test } from 'vitest';
import { CAT_MOODS, MAPS } from '@psv/shared';
import type { CatMood, MapDef } from '@psv/shared';
import { dailyCatPlan } from './catDay';

const days = (n: number): string[] =>
  Array.from({ length: n }, (_, i) =>
    new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10),
  );

describe('dailyCatPlan', () => {
  test('하루 계획은 날짜마다 결정적이고 날짜가 바뀌면 달라질 수 있음', () => {
    expect(dailyCatPlan('2026-12-15', MAPS.parkseung)).toEqual(
      dailyCatPlan('2026-12-15', MAPS.parkseung),
    );
    const plans = days(30).map((d) => dailyCatPlan(d, MAPS.parkseung));
    expect(new Set(plans.map((p) => p.mood)).size).toBeGreaterThanOrEqual(2);
    expect(new Set(plans.map((p) => p.homeSpot)).size).toBeGreaterThanOrEqual(2);
  });

  test('같은 날이면 맵이 달라도 기분이 같음', () => {
    for (const d of days(30)) {
      expect(dailyCatPlan(d, MAPS.dong101).mood).toBe(dailyCatPlan(d, MAPS.parkseung).mood);
    }
  });

  test('homeSpot은 catSpots 키, hideSpotIndex는 hideSpots 범위 안', () => {
    for (const map of Object.values(MAPS)) {
      const keys = Object.keys(map.catSpots);
      for (const d of days(60)) {
        const plan = dailyCatPlan(d, map);
        expect(CAT_MOODS).toContain(plan.mood);
        expect(keys).toContain(plan.homeSpot);
        expect(Number.isInteger(plan.hideSpotIndex)).toBe(true);
        expect(plan.hideSpotIndex).toBeGreaterThanOrEqual(0);
        expect(plan.hideSpotIndex).toBeLessThan(map.hideSpots.length);
      }
    }
  });

  test('hideSpots가 비어 있으면 hideSpotIndex 0', () => {
    const map: MapDef = { ...MAPS.parkseung, hideSpots: [] };
    expect(dailyCatPlan('2026-12-15', map).hideSpotIndex).toBe(0);
  });

  test('기분 분포: 1년치에서 좋은 날이 나쁜 날보다 많고 모든 기분이 나옴', () => {
    const count: Record<CatMood, number> = { good: 0, normal: 0, grumpy: 0 };
    for (let i = 0; i < 365; i++) {
      const d = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
      count[dailyCatPlan(d, MAPS.parkseung).mood]++;
    }
    expect(count.grumpy).toBeGreaterThan(0);
    expect(count.good).toBeGreaterThan(count.grumpy);
    expect(count.normal).toBeGreaterThan(count.grumpy);
  });
});
