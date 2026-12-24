import { homeSeats } from '@psv/game-core';
import { expect, it } from 'vitest';
import { createSeatMotion, followSwing, seatPlace } from './seating';

const place = seatPlace({
  key: 'furn_chair:0',
  owner: 'furn_chair',
  pose: 'sit',
  x: 4,
  z: 4,
  y: 0.48,
  ry: Math.PI / 2,
  area: { x0: 3.5, z0: 3.5, x1: 4.5, z1: 4.5 },
});

const noLie = () => ({ amount: 0, from: { x: 0, y: 0, z: 0 } });

it('낮은 방석은 다리를 뻗고, 의자는 가구 앞쪽(ry 방향)으로 당겨 앉는다', () => {
  expect(place.activity).toBe('chairSeat');
  expect(place.x).toBeGreaterThan(4);
  expect(place.z).toBeCloseTo(4);
  const [cushion] = homeSeats([{ id: 'furn_cushion', x: 4, z: 4, rot: 0 }]);
  expect(cushion && seatPlace(cushion).activity).toBe('floorSeat');
});

it('앉을 때와 일어날 때 튀지 않고 잇고, 일어나면 앉기 전 자리로 돌아온다', () => {
  const stand = { x: 2.8, y: 0, z: 4, ry: 0, tilt: 0 };
  const m = createSeatMotion();
  m.update(null, stand, 16, false);
  expect(m.at).toEqual(stand);
  let prev = m.at.x;
  for (const target of [place, null]) {
    for (let i = 0; i < 30; i++) {
      m.update(target, stand, 16, false);
      expect(Math.abs(m.at.x - prev)).toBeLessThan(0.12);
      prev = m.at.x;
    }
    expect(m.at.x).toBeCloseTo(target ? target.x : stand.x);
    expect(m.at.y).toBeCloseTo(target ? target.y : stand.y);
  }
});

it('이미 앉아 있던 주민은 처음부터 자리에 있다', () => {
  const m = createSeatMotion();
  m.update(place, { x: 2.8, y: 0, z: 4, ry: 0, tilt: 0 }, 0, false);
  expect(m.at.x).toBeCloseTo(place.x);
  const label = { x: 0, y: 0, z: 0 };
  m.labelAt(2.2, label, noLie());
  expect(label.y).toBeCloseTo(place.y + 1.6);
});

it('그네: 몸과 이름표는 판을 따라 기울고, 카메라가 볼 자리와 그림자는 흔들리지 않는다', () => {
  const spot = {
    key: '',
    owner: '',
    pose: 'swing',
    x: 8,
    z: 23,
    y: 0.5,
    ry: 0,
    area: { x0: 7, z0: 22, x1: 11, z1: 24 },
  } as const;
  const swing = seatPlace(spot);
  const m = createSeatMotion();
  const stand = { x: 8, y: 0, z: 24, ry: 0, tilt: 0 };
  m.update(swing, stand, 16, false);
  const calm = { ...m.focus };
  followSwing(swing, { x: 8, y: 0.7, z: 22.3, tilt: 0.4 });
  m.update(swing, stand, 16, false);
  expect(m.at.tilt).toBeCloseTo(0.4);
  expect(m.at.z).toBeCloseTo(22.3, 1);
  expect(m.focus).toEqual(calm);
  expect(m.shadowY).toBe(0);
  const label = { x: 0, y: 0, z: 0 };
  m.labelAt(2.2, label, noLie());
  // 좌석이 뒤로 올라가면 머리는 앞(+z)으로 온다
  expect(label.z).toBeGreaterThan(m.at.z + 0.3);
  expect(label.y).toBeGreaterThan(m.at.y + 1);
});

it('침대: 누우면 이름표가 머리 바깥에 있고, 씅질이를 무릎에 올리면 침대 위에서 상체만 세운다', () => {
  const [bed] = homeSeats([{ id: 'furn_bed', x: 4, z: 4, rot: 0 }]);
  if (!bed) throw new Error('침대 자리가 없다');
  const stand = { x: 6, y: 0, z: 4, ry: 0, tilt: 0 };
  const lying = seatPlace(bed);
  const sitting = seatPlace(bed, true);
  expect([lying.activity, sitting.activity]).toEqual(['bedSeat', 'bedSitUp']);
  expect(Math.hypot(sitting.x - lying.x, sitting.z - lying.z)).toBeLessThan(0.15);
  expect(sitting.y).toBeCloseTo(lying.y, 1);
  // 의자·방석에는 영향이 없다
  const [chair] = homeSeats([{ id: 'furn_chair', x: 4, z: 4, rot: 0 }]);
  expect(chair && seatPlace(chair, true)).toEqual(chair && seatPlace(chair));

  const m = createSeatMotion();
  m.update(lying, stand, 0, true);
  const label = { x: 0, y: 0, z: 0 };
  const lie = noLie();
  m.labelAt(2.2, label, lie);
  // 발은 +z, 머리는 -z
  expect(lie.amount).toBe(1);
  expect(label.z).toBeLessThan(lie.from.z - 0.5);
  expect(label.y - m.at.y).toBeLessThan(0.5);
  for (let i = 0; i < 30; i++) m.update(sitting, stand, 16, false);
  m.labelAt(2.2, label, lie);
  expect(lie.amount).toBe(0);
  expect(label.y).toBeCloseTo(sitting.y + 1.6);
});
