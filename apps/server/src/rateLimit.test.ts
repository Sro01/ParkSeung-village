import { describe, expect, test } from 'vitest';
import { clientAddress, KeyedLimiter, TokenBucket } from './rateLimit';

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

describe('KeyedLimiter', () => {
  const rules = [
    { burst: 3, perSec: 3 / 60 },
    { burst: 5, perSec: 5 / 3600 },
  ];

  test('키마다 따로 세고, 규칙 하나라도 비면 막는다', () => {
    const l = new KeyedLimiter(rules);
    expect([l.take('a', 0), l.take('a', 0), l.take('a', 0), l.take('a', 0)]).toEqual([
      true,
      true,
      true,
      false,
    ]);
    expect(l.take('b', 0)).toBe(true);
    // 1분 뒤 분 단위 규칙은 찼지만 시간 단위 규칙은 2개만 남았다
    expect([l.take('a', 60_000), l.take('a', 60_000), l.take('a', 60_000)]).toEqual([
      true,
      true,
      false,
    ]);
  });

  test('막혀서 거절된 시도는 토큰을 쓰지 않는다(다른 규칙도)', () => {
    const l = new KeyedLimiter(rules);
    for (let i = 0; i < 3; i++) l.take('a', 0);
    for (let i = 0; i < 10; i++) expect(l.take('a', 1000)).toBe(false);
    expect([l.take('a', 60_000), l.take('a', 60_000), l.take('a', 60_000)]).toEqual([
      true,
      true,
      false,
    ]);
  });

  test('blocked는 토큰을 쓰지 않고 지금 막혔는지만 본다', () => {
    const l = new KeyedLimiter([{ burst: 2, perSec: 1 }]);
    expect(l.blocked('a', 0)).toBe(false);
    l.take('a', 0);
    expect(l.blocked('a', 0)).toBe(false);
    l.take('a', 0);
    expect(l.blocked('a', 0)).toBe(true);
    expect(l.blocked('a', 1000)).toBe(false);
  });

  test('오래 안 쓴 키는 정리한다', () => {
    const l = new KeyedLimiter([{ burst: 2, perSec: 1 }]);
    for (let i = 0; i < 100; i++) l.take(`k${i}`, 0);
    expect(l.size).toBe(100);
    l.take('later', 120_000);
    expect(l.size).toBe(1);
  });
});

describe('clientAddress', () => {
  const headers = (h: Record<string, string>) => (name: string) => h[name] ?? null;

  test('프록시를 믿지 않으면 소켓 주소만 쓴다(헤더 위조 무시)', () => {
    expect(clientAddress(headers({ 'x-real-ip': '1.1.1.1' }), '9.9.9.9', false)).toBe('9.9.9.9');
    expect(clientAddress(headers({}), undefined, false)).toBe(undefined);
  });

  test('프록시를 믿으면 X-Real-IP, 없으면 소켓 주소', () => {
    expect(clientAddress(headers({ 'x-real-ip': ' 1.1.1.1 ' }), '9.9.9.9', true)).toBe('1.1.1.1');
    expect(clientAddress(headers({ 'x-forwarded-for': '6.6.6.6' }), '9.9.9.9', true)).toBe(
      '9.9.9.9',
    );
  });
});
