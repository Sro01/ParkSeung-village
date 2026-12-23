import { expect, it } from 'vitest';
import { createSeatMotion, seatPlace } from './seating';

const place = seatPlace({
  key: 'furn_chair:0',
  owner: 'furn_chair',
  pose: 'sit',
  x: 4,
  z: 4,
  y: 0.48,
  ry: Math.PI / 2,
});

it('낮은 방석은 다리를 뻗고, 의자는 가구 앞쪽(ry 방향)으로 당겨 앉는다', () => {
  expect(place.activity).toBe('chairSeat');
  expect(place.x).toBeGreaterThan(4);
  expect(place.z).toBeCloseTo(4);
  const spot = { key: '', owner: '', pose: 'sit', x: 4, z: 4, y: 0.18, ry: 0 } as const;
  expect(seatPlace(spot).activity).toBe('floorSeat');
});

it('앉을 때와 일어날 때 튀지 않고 잇고, 일어나면 앉기 전 자리로 돌아온다', () => {
  const stand = { x: 2.8, y: 0, z: 4, ry: 0, tilt: 0 };
  const m = createSeatMotion();
  m.update(null, stand, 16);
  expect(m.at).toEqual(stand);
  let prev = m.at.x;
  for (const target of [place, null]) {
    for (let i = 0; i < 30; i++) {
      m.update(target, stand, 16);
      expect(Math.abs(m.at.x - prev)).toBeLessThan(0.12);
      prev = m.at.x;
    }
    expect(m.at.x).toBeCloseTo(target ? target.x : stand.x);
    expect(m.at.y).toBeCloseTo(target ? target.y : stand.y);
  }
});

it('이미 앉아 있던 주민은 처음부터 자리에 있다', () => {
  const m = createSeatMotion();
  m.update(place, { x: 2.8, y: 0, z: 4, ry: 0, tilt: 0 }, 0);
  expect(m.at.x).toBeCloseTo(place.x);
  expect(m.labelHeight(2.2)).toBeCloseTo(place.labelHeight);
});
