import { GROUND_BUGEO_RESPAWN_MS } from '@psv/shared';
import { describe, expect, it } from 'vitest';
import { GROUND_BUGEO_PICK_RADIUS, createGroundBugeoField } from './groundBugeo';

const spots = [
  { x: 10, z: 10 },
  { x: 20, z: 10 },
];

describe('createGroundBugeoField', () => {
  it('처음엔 모두 놓여 있고, 반경 안을 지나면 줍는다', () => {
    const field = createGroundBugeoField(spots);
    expect(field.present).toEqual([true, true]);
    expect(field.update(0, { x: 10 + GROUND_BUGEO_PICK_RADIUS + 0.1, z: 10 })).toBe(0);
    expect(field.update(100, { x: 10 + GROUND_BUGEO_PICK_RADIUS - 0.1, z: 10 })).toBe(1);
    expect(field.present).toEqual([false, true]);
    // 그 자리에 계속 서 있어도 다시 줍지 않는다
    expect(field.update(200, { x: 10, z: 10 })).toBe(0);
  });

  it('45초 뒤 다시 생긴다(가짜 시계)', () => {
    const field = createGroundBugeoField(spots);
    field.update(1000, { x: 20, z: 10 });
    expect(field.present[1]).toBe(false);
    field.update(1000 + GROUND_BUGEO_RESPAWN_MS - 1, { x: 0, z: 0 });
    expect(field.present[1]).toBe(false);
    field.update(1000 + GROUND_BUGEO_RESPAWN_MS, { x: 0, z: 0 });
    expect(field.present[1]).toBe(true);
  });

  it('다시 생긴 자리에 서 있으면 곧바로 또 줍는다', () => {
    const field = createGroundBugeoField(spots, 500);
    expect(field.update(0, { x: 10, z: 10 })).toBe(1);
    expect(field.update(500, { x: 10, z: 10 })).toBe(1);
  });
});
