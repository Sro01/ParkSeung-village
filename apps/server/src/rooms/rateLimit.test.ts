import { describe, expect, test } from 'vitest';
import { TokenBucket } from './rateLimit';

describe('TokenBucket', () => {
  test('버스트만큼 바로 쓰고 그다음은 막는다', () => {
    const b = new TokenBucket({ burst: 3, perSec: 1 }, 0);
    expect([b.take(0), b.take(0), b.take(0), b.take(0)]).toEqual([true, true, true, false]);
  });

  test('초당 perSec개씩 다시 찬다', () => {
    const b = new TokenBucket({ burst: 3, perSec: 1 }, 0);
    for (let i = 0; i < 3; i++) b.take(0);
    expect(b.take(999)).toBe(false);
    expect(b.take(1000)).toBe(true);
    expect(b.take(1000)).toBe(false);
  });

  test('오래 쉬어도 버스트를 넘게 쌓이지 않는다', () => {
    const b = new TokenBucket({ burst: 2, perSec: 10 }, 0);
    expect([b.take(60_000), b.take(60_000), b.take(60_000)]).toEqual([true, true, false]);
  });

  test('1.5초에 1번', () => {
    const b = new TokenBucket({ burst: 1, perSec: 1 / 1.5 }, 0);
    expect(b.take(0)).toBe(true);
    expect(b.take(1499)).toBe(false);
    expect(b.take(1500)).toBe(true);
  });

  test('시각이 거꾸로 가도 토큰이 늘지 않는다', () => {
    const b = new TokenBucket({ burst: 1, perSec: 1 }, 5000);
    expect(b.take(5000)).toBe(true);
    expect(b.take(0)).toBe(false);
    expect(b.take(5999)).toBe(false);
    expect(b.take(6000)).toBe(true);
  });
});
