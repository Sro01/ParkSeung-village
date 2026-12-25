import { XMAS_ENDS_AT } from '@psv/shared';
import { describe, expect, test } from 'vitest';
import { allowedOrigin, loadConfig } from './config';

describe('loadConfig', () => {
  test('기본값', () => {
    expect(loadConfig({})).toEqual({
      port: 2567,
      dbPath: './data/psv.sqlite',
      corsOrigins: [],
      trustProxy: false,
      xmasEndsAt: XMAS_ENDS_AT,
    });
  });

  test('환경 변수, CORS_ORIGIN은 쉼표로 여러 개', () => {
    expect(
      loadConfig({
        PORT: '2570',
        DB_PATH: '/tmp/x.sqlite',
        CORS_ORIGIN: 'https://a.app, https://b.app,',
      }),
    ).toEqual({
      port: 2570,
      dbPath: '/tmp/x.sqlite',
      corsOrigins: ['https://a.app', 'https://b.app'],
      trustProxy: false,
      xmasEndsAt: XMAS_ENDS_AT,
    });
  });

  test('TRUST_PROXY는 1·true일 때만 켠다', () => {
    expect(loadConfig({ TRUST_PROXY: '1' }).trustProxy).toBe(true);
    expect(loadConfig({ TRUST_PROXY: 'true' }).trustProxy).toBe(true);
    expect(loadConfig({ TRUST_PROXY: '0' }).trustProxy).toBe(false);
    expect(loadConfig({ TRUST_PROXY: 'yes please' }).trustProxy).toBe(false);
  });

  test('XMAS_ENDS_AT은 시간대가 있는 시각만 받는다', () => {
    expect(loadConfig({ XMAS_ENDS_AT: '2027-01-08T00:00:00+09:00' }).xmasEndsAt).toBe(
      Date.UTC(2027, 0, 7, 15),
    );
    expect(() => loadConfig({ XMAS_ENDS_AT: '2027-01-08T00:00:00' })).toThrow();
    expect(() => loadConfig({ XMAS_ENDS_AT: '내년' })).toThrow();
  });

  test('잘못된 PORT는 시작을 멈춘다', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow();
    expect(() => loadConfig({ PORT: '70000' })).toThrow();
  });
});

describe('allowedOrigin', () => {
  test('목록이 비거나 *이면 요청 출처를 그대로', () => {
    expect(allowedOrigin('http://192.168.0.5:5173', [])).toBe('http://192.168.0.5:5173');
    expect(allowedOrigin(undefined, ['*'])).toBe('*');
  });

  test('목록이 있으면 목록 안의 출처만', () => {
    expect(allowedOrigin('https://b.app', ['https://a.app', 'https://b.app'])).toBe(
      'https://b.app',
    );
    expect(allowedOrigin('https://evil.example', ['https://a.app'])).toBe('https://a.app');
  });
});
