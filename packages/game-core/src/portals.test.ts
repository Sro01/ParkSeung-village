import { isWalkable, MAPS, type MapDef, type MapId } from '@psv/shared';
import { describe, expect, test } from 'vitest';
import { findPath } from './pathfinding';
import { cloneArrival, isPortalArrival, portalArrival } from './portals';
import { SNOWMAN_KEEP_CLEAR_M } from './snowmen';

const routes = Object.values(MAPS).flatMap((map) => map.portals.map((p) => ({ map, p })));

describe.each(routes.map((r) => [`${r.p.to} → ${r.map.id}`, r] as const))('%s', (_name, r) => {
  const { map, p } = r;
  const grid = [0, 0.25, 0.5, 0.75, 0.999];
  // 앞뒤·좌우 난수를 고루 넣는다
  const spots = grid.flatMap((a) =>
    grid.map((b) => {
      let i = 0;
      return portalArrival(map, p.to, () => (i++ % 2 === 0 ? a : b));
    }),
  );

  test('돌아가는 포털 바로 앞에서 포털을 등지고 선다', () => {
    const stood = spots.filter((s) => s !== null);
    expect(new Set(stood.map((s) => `${s.x},${s.z}`)).size).toBeGreaterThan(5);
    for (const s of stood) {
      expect(isWalkable(map, s)).toBe(true);
      expect(findPath(map, s, map.spawn)).not.toBeNull();
      const [dx, dz] = [s.x - p.at.x, s.z - p.at.z];
      expect(dx * Math.sin(s.ry) + dz * Math.cos(s.ry)).toBeGreaterThanOrEqual(0.99);
      // 눈사람이 막지 못하는 원 안이다
      expect(Math.hypot(dx, dz)).toBeLessThan(SNOWMAN_KEEP_CLEAR_M);
      expect(isPortalArrival(map, s)).toBe(true);
    }
  });

  test('막히지 않은 자리를 스무 번 안에 찾는다', () => {
    for (let i = 0; i < 50; i++) expect(portalArrival(map, p.to, Math.random)).not.toBeNull();
  });
});

test('게임에서 돌아오면 게임 아치 앞 한쪽 옆에 등지고 선다', () => {
  const map = MAPS.parkseung;
  for (let i = 0; i < 50; i++) {
    const s = cloneArrival(map, Math.random);
    expect(s).not.toBeNull();
    if (!s) continue;
    expect(isPortalArrival(map, s)).toBe(true);
    expect(map.cloneGate!.at.x - s.x).toBeGreaterThanOrEqual(0.8);
  }
});

test('짝이 되는 포털이 없거나 앞이 모두 막혔으면 null', () => {
  const none: [MapDef, MapId][] = [
    [MAPS.parkseung, 'myroom'],
    [MAPS.parkseung, 'parkseung'],
    [MAPS.dong101, 'xmas'],
  ];
  for (const [map, from] of none) expect(portalArrival(map, from, Math.random)).toBeNull();
  const walled = {
    ...MAPS.dong101,
    blocked: MAPS.dong101.blocked.map((r) => '#'.repeat(r.length)),
  };
  expect(portalArrival(walled, 'parkseung', Math.random)).toBeNull();
});

test('보통 시작 지점은 포털로 도착한 자리로 보지 않는다', () => {
  for (const map of Object.values(MAPS))
    expect(isPortalArrival(map, { ...map.spawn, ry: 0 })).toBe(false);
});
