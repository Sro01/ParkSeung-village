import { createProgress } from '@psv/shared';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api } from './api';

function respond(status: number, body: unknown) {
  return vi.fn(() =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      }),
    ),
  );
}

describe('api 오류 구분', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  test('없는 이전 코드는 INVALID_CODE', async () => {
    vi.stubGlobal('fetch', respond(404, { error: 'INVALID_CODE' }));
    expect(await api.transfer('ABCDEFGH')).toEqual({ ok: false, error: 'INVALID_CODE' });
  });

  test('없는 마을은 NO_VILLAGE', async () => {
    vi.stubGlobal('fetch', respond(404, { error: 'NO_VILLAGE' }));
    expect(await api.getVillage('ABCDEF')).toEqual({ ok: false, error: 'NO_VILLAGE' });
  });

  test('429는 RATE_LIMITED, 백업 없는 이전 코드 발급은 NO_PLAYER(BAD_REQUEST로 뭉개지 않음)', async () => {
    vi.stubGlobal('fetch', respond(429, { error: 'RATE_LIMITED' }));
    expect(await api.createVillage('id-1')).toEqual({ ok: false, error: 'RATE_LIMITED' });
    expect(await api.getVillage('ABCDEF')).toEqual({ ok: false, error: 'RATE_LIMITED' });
    vi.stubGlobal('fetch', respond(404, { error: 'NO_PLAYER' }));
    expect(await api.issueTransferCode('id-1')).toEqual({ ok: false, error: 'NO_PLAYER' });
    vi.stubGlobal('fetch', respond(400, { error: 'WHATEVER' }));
    expect(await api.createVillage('id-1')).toEqual({ ok: false, error: 'BAD_REQUEST' });
  });

  test('백업 응답은 병합된 진행을 돌려준다', async () => {
    const merged = createProgress('id-1', '고양이집사', 'male', 1000);
    vi.stubGlobal('fetch', respond(200, { ok: true, progress: merged }));
    expect(await api.backupProgress(merged)).toEqual({
      ok: true,
      data: { ok: true, progress: merged },
    });
  });

  test('네트워크 실패는 NETWORK', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    expect(await api.issueTransferCode('id-1')).toEqual({ ok: false, error: 'NETWORK' });
  });

  test('응답이 없으면 시간 초과로 NETWORK', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            );
          }),
      ),
    );
    const pending = api.getVillage('ABCDEF');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await pending).toEqual({ ok: false, error: 'NETWORK' });
  });

  test('서버 오류·이상한 응답은 SERVER', async () => {
    vi.stubGlobal('fetch', respond(500, { message: 'x' }));
    expect(await api.createVillage('id-1')).toEqual({ ok: false, error: 'SERVER' });
    vi.stubGlobal('fetch', respond(200, { kode: 'ABCDEF' }));
    expect(await api.createVillage('id-1')).toEqual({ ok: false, error: 'SERVER' });
  });

  test('정상 응답은 검증된 값을 돌려주고 계약대로 요청한다', async () => {
    const progress = createProgress('server-id', '고양이집사', 'male', 1000);
    const fetchMock = respond(200, { progress });
    vi.stubGlobal('fetch', fetchMock);
    const local = createProgress('local-id', '집사', 'female', 2000);
    expect(await api.transfer('ABCDEFGH', local)).toEqual({ ok: true, data: progress });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/api\/transfer$/);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ code: 'ABCDEFGH', localProgress: local });
  });

  test('랭킹 조회 경로와 쿼리', async () => {
    const fetchMock = respond(200, {
      entries: [{ nickname: '집사', playerId: 'p', score: 10, rank: 1 }],
    });
    vi.stubGlobal('fetch', fetchMock);
    const res = await api.getRankings('flee366', 'friends', 'id 1');
    expect(res.ok).toBe(true);
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toMatch(/\/api\/rankings\/flee366\?scope=friends&playerId=id\+1$/);
  });
});
