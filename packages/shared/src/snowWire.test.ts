import { expect, test } from 'vitest';
import { packSnow, snowRounded, unpackSnow } from './snowWire';

const path = { x: 12.3456, y: 0.0004, z: 47.9996, vx: -14.98765, vy: 3.21, vz: 0.0049 };
const rounded = { x: 12.346, y: 0, z: 48, vx: -14.988, vy: 3.21, vz: 0.005 };

test('던진 눈덩이는 정수로 싣고 1mm까지 되살린다', () => {
  const wire = packSnow({ type: 'snowThrown', message: { id: 7, from: 'abc', ...path } });
  expect(wire.body.slice(2).every(Number.isInteger)).toBe(true);
  expect(unpackSnow(wire.type, wire.body)).toEqual({
    type: 'snowThrown',
    message: { id: 7, from: 'abc', ...rounded },
  });
});

test('받는 쪽이 읽는 값은 snowRounded와 같다', () => {
  for (const v of Object.values(path)) {
    const { body, type } = packSnow({
      type: 'snowHit',
      message: { id: 1, x: v, y: 0, z: 0, target: '', froze: false },
    });
    expect(unpackSnow(type, body)?.message.x).toBe(snowRounded(v));
  }
});

test('맞은 사람은 있을 때만 싣는다', () => {
  const at = { id: 3, x: 1, y: 2, z: 3 };
  const missed = { ...at, target: '', froze: false };
  const struck = { ...at, target: 'xyz', froze: true };
  const none = packSnow({ type: 'snowHit', message: missed });
  const some = packSnow({ type: 'snowHit', message: struck });
  expect(none.body).toHaveLength(4);
  expect(unpackSnow(none.type, none.body)?.message).toEqual(missed);
  expect(unpackSnow(some.type, some.body)?.message).toEqual(struck);
});

test('다른 메시지는 건드리지 않는다', () => {
  expect(unpackSnow('phrase', { from: 'a', id: 'hi' })).toBeNull();
});
