import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createProgress, type PlayerProgress } from '@psv/shared';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { finishCloneMatch, winsOf } from '../db/cloneMatches';
import { getDb, type Db } from '../db/database';
import { claimHouse, housesOf } from '../db/houses';
import { getPlayerProgress } from '../db/players';
import { addVillageMember, createVillage, getVillage, villageCodesOf } from '../db/villages';
import { createApp } from './routes';

let db: Db;
let server: Server;
let base: string;
/** 문패를 고치라고 알린 사람들 */
let changed: string[];

async function start(corsOrigins?: readonly string[]) {
  db = getDb(':memory:');
  changed = [];
  server = createServer(
    createApp({ db, corsOrigins, onResidentChange: (playerId) => changed.push(playerId) }),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

beforeEach(() => start());
afterEach(async () => {
  vi.useRealTimers();
  await new Promise((resolve) => server.close(resolve));
  db.close();
});

interface Res {
  status: number;
  body: unknown;
  headers: Headers;
}

async function call(method: string, path: string, body?: unknown, raw?: string): Promise<Res> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers:
      body !== undefined || raw !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
}
const post = (path: string, body: unknown) => call('POST', path, body);
const get = (path: string) => call('GET', path);

const BAD = { error: 'BAD_REQUEST' };

function progress(playerId: string, patch: Partial<PlayerProgress> = {}): PlayerProgress {
  return { ...createProgress(playerId, '고양이집사', 'female', 1000), ...patch };
}

// Date만 가짜로 돌려 빈도 제한 창을 넘긴다(소켓 타이머는 진짜 그대로).
let clock = Date.UTC(2026, 11, 16, 3, 0, 0);
function useClock() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(clock);
}
function advance(ms: number) {
  clock += ms;
  vi.setSystemTime(clock);
}

describe('health', () => {
  test('프로토콜 버전을 알려 준다', async () => {
    expect(await get('/health')).toMatchObject({ status: 200, body: { ok: true, protocol: 1 } });
  });
});

describe('POST /api/players 백업', () => {
  test('저장하고 ok', async () => {
    const p = progress('p1', { bugeo: 9 });
    expect(await post('/api/players', { playerId: 'p1', progress: p })).toMatchObject({
      status: 200,
      body: { ok: true },
    });
    expect(getPlayerProgress(db, 'p1')).toEqual(p);
  });

  test('닉네임이 바뀔 때만 문패를 고치라고 알린다', async () => {
    const save = (nickname: string, updatedAt: number) =>
      post('/api/players', { playerId: 'p1', progress: progress('p1', { nickname, updatedAt }) });
    await save('첫이름', 1000);
    await save('첫이름', 2000);
    expect(changed).toEqual(['p1']);
    await save('새이름', 3000);
    expect(changed).toEqual(['p1', 'p1']);
  });

  test('닉네임은 앞뒤 빈칸(전각 포함)을 떼고 저장하고 나머지 진행은 보낸 그대로다', async () => {
    const sent = progress('p1', { nickname: `집사${'\u3000'.repeat(18_000)}`, bugeo: 9 });
    const res = await post('/api/players', { playerId: 'p1', progress: sent });
    const saved = { ...sent, nickname: '집사' };
    expect(res).toMatchObject({ status: 200, body: { ok: true, progress: saved } });
    expect(getPlayerProgress(db, 'p1')).toEqual(saved);
    // 같은 값을 다시 보내도 이름이 바뀐 것으로 보지 않는다
    await post('/api/players', { playerId: 'p1', progress: sent });
    expect(changed).toEqual(['p1']);

    await post('/api/players', { playerId: 'p2', progress: progress('p2') });
    const { code } = (await post('/api/players/p2/transfer-code', {})).body as { code: string };
    const localProgress = { ...sent, updatedAt: 5000 };
    const moved = await post('/api/transfer', { code, localProgress });
    expect(moved.body).toMatchObject({ progress: { playerId: 'p2', nickname: '집사' } });
    expect(getPlayerProgress(db, 'p2')?.nickname).toBe('집사');
  });

  test('오래된 updatedAt의 소모성 값은 무시하지만 응답은 ok와 병합된 진행', async () => {
    await post('/api/players', {
      playerId: 'p1',
      progress: progress('p1', { bugeo: 9, updatedAt: 2000 }),
    });
    const res = await post('/api/players', {
      playerId: 'p1',
      progress: progress('p1', { bugeo: 1, updatedAt: 1500 }),
    });
    expect(res).toMatchObject({ status: 200, body: { ok: true, progress: { bugeo: 9 } } });
    expect(getPlayerProgress(db, 'p1')?.bugeo).toBe(9);
  });

  test('저장된 진행과 병합: 옛 기기가 나중에 보내도 모은 것(자국·옷·친밀도)은 잃지 않는다', async () => {
    const merged = progress('p1', {
      bugeo: 30,
      affinityPoints: 500,
      biteMarks: ['neck', 'leftArm'],
      ownedItems: ['top_basic', 'bottom_basic', 'hat_straw'],
      updatedAt: 5000,
    });
    await post('/api/players', { playerId: 'p1', progress: merged });
    const oldDevice = progress('p1', {
      bugeo: 4,
      affinityPoints: 100,
      biteMarks: ['rightLeg'],
      updatedAt: 6000,
    });
    const res = await post('/api/players', { playerId: 'p1', progress: oldDevice });
    const saved = getPlayerProgress(db, 'p1');
    expect(res.body).toEqual({ ok: true, progress: saved });
    expect(saved).toMatchObject({ bugeo: 4, affinityPoints: 500, updatedAt: 6000 });
    expect(new Set(saved?.biteMarks)).toEqual(new Set(['neck', 'leftArm', 'rightLeg']));
    expect(saved?.ownedItems).toContain('hat_straw');
  });

  test('1분 넘게 미래인 updatedAt은 서버 시각으로 깎아 저장해 다음 백업을 막지 않는다', async () => {
    useClock();
    const now = Date.now();
    await post('/api/players', {
      playerId: 'p1',
      progress: progress('p1', { bugeo: 1, updatedAt: now + 365 * 86_400_000 }),
    });
    expect(getPlayerProgress(db, 'p1')?.updatedAt).toBe(now);
    advance(1000);
    await post('/api/players', {
      playerId: 'p1',
      progress: progress('p1', { bugeo: 42, updatedAt: Date.now() }),
    });
    expect(getPlayerProgress(db, 'p1')?.bugeo).toBe(42);
    // 1분 안쪽의 시계 차이는 그대로 둔다
    advance(1000);
    const nearFuture = Date.now() + 30_000;
    await post('/api/players', {
      playerId: 'p1',
      progress: progress('p1', { bugeo: 43, updatedAt: nearFuture }),
    });
    expect(getPlayerProgress(db, 'p1')?.updatedAt).toBe(nearFuture);
  });

  test('모양이 틀린 진행은 400', async () => {
    const res = await post('/api/players', {
      playerId: 'p1',
      progress: { ...progress('p1'), bugeo: '많이' },
    });
    expect(res).toMatchObject({ status: 400, body: BAD });
    expect(await post('/api/players', { playerId: 'p1' })).toMatchObject({
      status: 400,
      body: BAD,
    });
    expect(getPlayerProgress(db, 'p1')).toBe(null);
  });

  test('playerId 불일치는 400', async () => {
    expect(await post('/api/players', { playerId: 'p2', progress: progress('p1') })).toMatchObject({
      status: 400,
      body: BAD,
    });
    expect(getPlayerProgress(db, 'p1')).toBe(null);
    expect(getPlayerProgress(db, 'p2')).toBe(null);
  });

  test('허용되지 않는 닉네임은 400', async () => {
    const res = await post('/api/players', {
      playerId: 'p1',
      progress: progress('p1', { nickname: '박씅질' }),
    });
    expect(res).toMatchObject({ status: 400, body: BAD });
  });
});

describe('이전 코드', () => {
  async function backup(p: PlayerProgress) {
    expect((await post('/api/players', { playerId: p.playerId, progress: p })).status).toBe(200);
  }

  test('백업이 없는 플레이어는 404 NO_PLAYER', async () => {
    expect(await post('/api/players/nobody/transfer-code', {})).toMatchObject({
      status: 404,
      body: { error: 'NO_PLAYER' },
    });
  });

  test('발급 → 다른 기기에서 transfer → 같은 진행', async () => {
    const p = progress('p1', { bugeo: 12, biteMarks: ['neck'] });
    await backup(p);
    const issued = await post('/api/players/p1/transfer-code', {});
    expect(issued.status).toBe(200);
    const { code } = issued.body as { code: string };
    expect(code).toMatch(/^[23456789A-HJKMNP-Z]{8}$/);
    expect(await post('/api/transfer', { code })).toEqual(
      expect.objectContaining({ status: 200, body: { progress: p } }),
    );
  });

  test('재발급하면 옛 코드는 404 INVALID_CODE', async () => {
    await backup(progress('p1'));
    const first = ((await post('/api/players/p1/transfer-code', {})).body as { code: string }).code;
    const second = ((await post('/api/players/p1/transfer-code', {})).body as { code: string })
      .code;
    expect(await post('/api/transfer', { code: first })).toMatchObject({
      status: 404,
      body: { error: 'INVALID_CODE' },
    });
    expect((await post('/api/transfer', { code: second })).status).toBe(200);
  });

  test('소문자·하이픈·공백이 섞여도 된다', async () => {
    await backup(progress('p1'));
    const code = ((await post('/api/players/p1/transfer-code', {})).body as { code: string }).code;
    const messy = ` ${code.slice(0, 4).toLowerCase()}-${code.slice(4)} `;
    expect((await post('/api/transfer', { code: messy })).status).toBe(200);
  });

  test('혼동 문자·길이 틀림·없는 코드는 404 INVALID_CODE', async () => {
    for (const code of ['ABCD0EFG', 'ABCDIEFG', 'ABC', '22222222']) {
      expect(await post('/api/transfer', { code })).toMatchObject({
        status: 404,
        body: { error: 'INVALID_CODE' },
      });
    }
  });

  test('본문 모양이 틀리면 400', async () => {
    expect(await post('/api/transfer', { code: 5 })).toMatchObject({ status: 400, body: BAD });
    expect(
      await post('/api/transfer', { code: '22222222', localProgress: { bugeo: 1 } }),
    ).toMatchObject({
      status: 400,
      body: BAD,
    });
  });

  test('진행이 있는 기기에서 transfer → 큰 값·합집합 병합, playerId 통일, 랭킹·마을 이전', async () => {
    const remote = progress('remote', {
      bugeo: 5,
      affinityPoints: 300,
      biteMarks: ['neck'],
      ownedItems: ['top_basic', 'bottom_basic', 'hat_straw'],
      updatedAt: 5000,
    });
    await backup(remote);
    const local = progress('local', {
      bugeo: 20,
      affinityPoints: 100,
      biteMarks: ['leftArm'],
      ownedItems: ['top_basic', 'bottom_basic', 'top_vneck_short'],
      updatedAt: 3000,
    });
    await backup(local);

    // 옛 기기 ID로 남긴 랭킹 기록과 마을 참여
    expect((await post('/api/scores', score('local', 'flee366', 50, 60_000))).body).toMatchObject({
      accepted: true,
    });
    const villageCode = (
      (await post('/api/villages', { playerId: 'local' })).body as { code: string }
    ).code;

    // 집: 옛 ID만 가진 마을은 옮겨 오고, 둘 다 가진 마을은 받는 쪽 자리가 남는다
    claimHouse(db, villageCode, 'local', 3, 1);
    const shared = createVillage(db, 'local', 1, Math.random);
    addVillageMember(db, shared, 'remote', 1);
    claimHouse(db, shared, 'local', 4, 1);
    claimHouse(db, shared, 'remote', 5, 2);

    const code = ((await post('/api/players/remote/transfer-code', {})).body as { code: string })
      .code;
    changed = [];
    const res = await post('/api/transfer', { code, localProgress: local });
    expect(res.status).toBe(200);
    expect(changed).toEqual(['local', 'remote']);
    expect(housesOf(db, 'local').size).toBe(0);
    expect(housesOf(db, 'remote')).toEqual(
      new Map([
        [villageCode, 3],
        [shared, 5],
      ]),
    );
    const merged = (res.body as { progress: PlayerProgress }).progress;
    expect(merged.playerId).toBe('remote');
    expect(merged.bugeo).toBe(20);
    expect(merged.affinityPoints).toBe(300);
    expect([...merged.biteMarks].sort()).toEqual(['leftArm', 'neck']);
    expect([...merged.ownedItems].sort()).toEqual([
      'bottom_basic',
      'hat_straw',
      'top_basic',
      'top_vneck_short',
    ]);

    expect(getPlayerProgress(db, 'remote')).toEqual(merged);
    expect(getPlayerProgress(db, 'local')).toBe(null);

    const rankings = await get('/api/rankings/flee366?scope=global&playerId=remote');
    expect(rankings.body).toMatchObject({
      entries: [{ score: 50, rank: 1 }],
      me: { score: 50, rank: 1 },
    });
    expect(villageCodesOf(db, 'remote').sort()).toEqual([villageCode, shared].sort());
    expect(villageCodesOf(db, 'local')).toEqual([]);
  });

  test('승수는 두 기기 것을 더하고, 응답을 못 받아 같은 코드로 다시 보내거나 자기 코드를 넣어도 두 배가 되지 않는다', async () => {
    const [remote, local] = [progress('remote'), progress('local')];
    await backup(remote);
    await backup(local);
    const win = (matchId: string, playerId: string) =>
      finishCloneMatch(db, {
        matchId,
        code: 'ABC234',
        winner: { playerId, nickname: '고양이집사' },
        nowMs: 1,
      });
    win('m1', 'remote');
    win('m2', 'local');
    win('m3', 'local');
    const code = ((await post('/api/players/remote/transfer-code', {})).body as { code: string })
      .code;
    const transfer = async (localProgress: PlayerProgress) =>
      expect((await post('/api/transfer', { code, localProgress })).status).toBe(200);
    await transfer(local);
    expect([winsOf(db, 'local'), winsOf(db, 'remote')]).toEqual([0, 3]);
    await transfer(local);
    await transfer(remote);
    expect(winsOf(db, 'remote')).toBe(3);
    // 응답을 못 받은 기기가 옛 ID로 더 이겨도 다음 합치기 때 따라온다
    win('m4', 'local');
    await transfer(local);
    expect([winsOf(db, 'local'), winsOf(db, 'remote')]).toEqual([0, 4]);
  });

  test('같은 기기 ID의 진행을 넣어도 지우지 않는다', async () => {
    const p = progress('p1', { bugeo: 4 });
    await backup(p);
    const code = ((await post('/api/players/p1/transfer-code', {})).body as { code: string }).code;
    const res = await post('/api/transfer', { code, localProgress: p });
    expect(res.status).toBe(200);
    expect(getPlayerProgress(db, 'p1')).toEqual(p);
  });
});

describe('마을', () => {
  test('만들고 조회, 소문자 코드도 된다', async () => {
    const created = await post('/api/villages', { playerId: 'p1' });
    expect(created.status).toBe(200);
    const { code } = created.body as { code: string };
    expect(code).toMatch(/^[23456789A-HJKMNP-Z]{6}$/);
    expect(await get(`/api/villages/${code.toLowerCase()}`)).toMatchObject({
      status: 200,
      body: { code, plays: 0, revealedAt: null },
    });
  });

  test('없는 코드·혼동 문자는 404 NO_VILLAGE이고 마을이 생기지 않는다', async () => {
    const count = () =>
      db.prepare<[], { n: number }>('SELECT COUNT(*) AS n FROM villages').get()?.n;
    for (const code of ['ZZZZZZ', 'ABC0DE', 'abc', '']) {
      expect(await get(`/api/villages/${code}`)).toMatchObject({
        status: 404,
        body: code === '' ? expect.anything() : { error: 'NO_VILLAGE' },
      });
    }
    expect(count()).toBe(0);
  });

  test('플레이어당 1분에 3번까지 만든다', async () => {
    useClock();
    for (let i = 0; i < 3; i++)
      expect((await post('/api/villages', { playerId: 'p1' })).status).toBe(200);
    expect(await post('/api/villages', { playerId: 'p1' })).toMatchObject({
      status: 429,
      body: { error: 'RATE_LIMITED' },
    });
    expect((await post('/api/villages', { playerId: 'p2' })).status).toBe(200);
    advance(60_001);
    expect((await post('/api/villages', { playerId: 'p1' })).status).toBe(200);
  });

  test('playerId를 바꿔 가며 만들어도 주소당 1분 5번에서 막힌다', async () => {
    useClock();
    for (let i = 0; i < 5; i++) {
      expect((await post('/api/villages', { playerId: `spam-${i}` })).status).toBe(200);
    }
    expect(await post('/api/villages', { playerId: 'spam-x' })).toMatchObject({
      status: 429,
      body: { error: 'RATE_LIMITED' },
    });
    advance(60_001);
    expect((await post('/api/villages', { playerId: 'spam-y' })).status).toBe(200);
  });

  test('playerId가 없으면 400', async () => {
    expect(await post('/api/villages', {})).toMatchObject({ status: 400, body: BAD });
  });
});

describe('코드 대입 막기', () => {
  test('없는 마을 조회·틀린 이전 코드가 주소당 1분 10번을 넘으면 맞는 코드도 429, 1분 뒤 풀린다', async () => {
    useClock();
    const { code } = (await post('/api/villages', { playerId: 'owner' })).body as { code: string };
    for (let i = 0; i < 20; i++) {
      expect((await get(`/api/villages/${code}`)).status).toBe(200);
    }
    for (let i = 0; i < 5; i++) {
      expect((await get('/api/villages/ZZZZZZ')).status).toBe(404);
      expect((await post('/api/transfer', { code: 'ZZZZZZZZ' })).status).toBe(404);
    }
    expect(await get(`/api/villages/${code}`)).toMatchObject({
      status: 429,
      body: { error: 'RATE_LIMITED' },
    });
    expect(await post('/api/transfer', { code: 'ZZZZZZZZ' })).toMatchObject({ status: 429 });
    advance(6_001);
    expect((await get(`/api/villages/${code}`)).status).toBe(200);
  });

  test('1분에 10번 안쪽이라도 1시간에 60번을 넘으면 막힌다', async () => {
    useClock();
    let failures = 0;
    for (let minute = 0; minute < 7; minute++) {
      if (minute > 0) advance(60_001);
      for (let i = 0; i < 10; i++) {
        if ((await get('/api/villages/ZZZZZZ')).status === 404) failures++;
      }
    }
    // 처음 60번 + 그사이 1분에 1번씩 다시 찬 만큼
    expect(failures).toBe(66);
    expect((await get('/api/villages/ZZZZZZ')).status).toBe(429);
  });
});

function score(
  playerId: string,
  game: 'flee366' | 'patChallenge' | 'findSeungjil',
  value: number,
  durationMs: number,
  villageCode?: string,
) {
  return {
    playerId,
    nickname: `주민${playerId}`.slice(0, 10),
    game,
    score: value,
    durationMs,
    villageCode,
  };
}

describe('POST /api/scores', () => {
  test('불가능한 점수는 accepted:false이고 랭킹·발전도 불변', async () => {
    const code = ((await post('/api/villages', { playerId: 'p1' })).body as { code: string }).code;
    const res = await post('/api/scores', score('p1', 'patChallenge', 10.5, 10_000, code));
    expect(res).toMatchObject({ status: 200, body: { accepted: false } });
    expect(res.body).not.toHaveProperty('village');
    expect((await get('/api/rankings/patChallenge')).body).toEqual({ entries: [] });
    expect(getVillage(db, code)?.plays).toBe(0);
  });

  test('최고 기록만 유지하고 rankGlobal을 준다', async () => {
    useClock();
    expect((await post('/api/scores', score('p1', 'patChallenge', 120, 10_000))).body).toEqual({
      accepted: true,
      rankGlobal: 1,
    });
    advance(5000);
    expect(
      (await post('/api/scores', score('p2', 'patChallenge', 150, 10_000))).body,
    ).toMatchObject({
      rankGlobal: 1,
    });
    advance(5000);
    expect((await post('/api/scores', score('p1', 'patChallenge', 90, 10_000))).body).toMatchObject(
      {
        accepted: true,
        rankGlobal: 2,
      },
    );
    const r = (await get('/api/rankings/patChallenge')).body as { entries: { score: number }[] };
    expect(r.entries.map((e) => e.score)).toEqual([150, 120]);
  });

  test('씅질이 찾기는 낮을수록 위', async () => {
    await post('/api/scores', score('p1', 'findSeungjil', 30.5, 31_000));
    await post('/api/scores', score('p2', 'findSeungjil', 12.25, 13_000));
    const r = (await get('/api/rankings/findSeungjil')).body as { entries: { score: number }[] };
    expect(r.entries.map((e) => e.score)).toEqual([12.25, 30.5]);
  });

  test('구성원의 10판째 revealedNow, 11판째는 아님', async () => {
    useClock();
    const code = ((await post('/api/villages', { playerId: 'p1' })).body as { code: string }).code;
    const results = [];
    for (let i = 0; i < 11; i++) {
      advance(5000);
      const res = await post(
        '/api/scores',
        score('p1', 'patChallenge', 10 + i, 10_000, code.toLowerCase()),
      );
      results.push((res.body as { village?: unknown }).village);
    }
    expect(results[0]).toEqual({ plays: 1, revealedNow: false, decorationIndex: 0 });
    expect(results[9]).toEqual({ plays: 10, revealedNow: true, decorationIndex: 9 });
    expect(results[10]).toEqual({ plays: 11, revealedNow: false, decorationIndex: null });
    expect(getVillage(db, code)).toMatchObject({ plays: 11, revealedAt: clock - 5000 });
  });

  test('구성원이 아니면 점수는 받되 발전도 불변', async () => {
    const code = ((await post('/api/villages', { playerId: 'p1' })).body as { code: string }).code;
    const res = await post('/api/scores', score('stranger', 'patChallenge', 50, 10_000, code));
    expect(res).toMatchObject({ status: 200, body: { accepted: true, rankGlobal: 1 } });
    expect(res.body).not.toHaveProperty('village');
    expect(getVillage(db, code)?.plays).toBe(0);
  });

  test('나중에 들어온 구성원의 판은 반영된다', async () => {
    const code = ((await post('/api/villages', { playerId: 'p1' })).body as { code: string }).code;
    addVillageMember(db, code, 'p2', Date.now());
    const res = await post('/api/scores', score('p2', 'patChallenge', 50, 10_000, code));
    expect(res.body).toMatchObject({ village: { plays: 1 } });
  });

  test('같은 playerId가 10초에 3번을 넘기면 429', async () => {
    useClock();
    for (let i = 0; i < 3; i++) {
      expect((await post('/api/scores', score('p1', 'patChallenge', 10, 10_000))).status).toBe(200);
    }
    expect(await post('/api/scores', score('p1', 'patChallenge', 10, 10_000))).toMatchObject({
      status: 429,
      body: { error: 'RATE_LIMITED' },
    });
    expect((await post('/api/scores', score('p2', 'patChallenge', 10, 10_000))).status).toBe(200);
    advance(10_001);
    expect((await post('/api/scores', score('p1', 'patChallenge', 10, 10_000))).status).toBe(200);
  });

  test('서버가 직접 세는 분신 씅질이 승수는 받지 않는다', async () => {
    expect(
      await post('/api/scores', {
        ...score('p1', 'patChallenge', 5, 10_000),
        game: 'cloneSeungjil',
      }),
    ).toMatchObject({ status: 400, body: BAD });
    expect((await get('/api/rankings/cloneSeungjil?playerId=p1')).body).toEqual({ entries: [] });
  });

  test('모르는 게임·숫자 아닌 점수·허용 안 되는 닉네임은 400', async () => {
    expect(
      await post('/api/scores', { ...score('p1', 'patChallenge', 1, 10_000), game: 'golf' }),
    ).toMatchObject({
      status: 400,
      body: BAD,
    });
    expect(
      await post('/api/scores', { ...score('p1', 'patChallenge', 1, 10_000), score: '1' }),
    ).toMatchObject({
      status: 400,
      body: BAD,
    });
    expect(
      await post('/api/scores', { ...score('p1', 'patChallenge', 1, 10_000), nickname: '이장님' }),
    ).toMatchObject({ status: 400, body: BAD });
  });
});

describe('GET /api/rankings', () => {
  interface Entry {
    nickname: string;
    playerId: string;
    score: number;
    rank: number;
  }
  const rankings = async (q: string) =>
    (await get(`/api/rankings/${q}`)).body as { entries: Entry[]; me?: Entry };

  test('상위 50개로 자르고, me는 50위 밖이어도 순위를 준다', async () => {
    useClock();
    for (let i = 0; i < 55; i++) {
      advance(1);
      await post('/api/scores', score(`p${String(i).padStart(2, '0')}`, 'patChallenge', i, 10_000));
    }
    const r = await rankings('patChallenge?scope=global&playerId=p00');
    expect(r.entries).toHaveLength(50);
    expect(r.entries[0]).toMatchObject({ score: 54, rank: 1, nickname: '주민p54' });
    expect(r.entries.map((e) => e.score)).toEqual([...Array(50).keys()].map((i) => 54 - i));
    expect(r.me).toMatchObject({ score: 0, rank: 55 });
  });

  test('playerId 자리에는 전체 ID 대신 앞 4자리 꼬리표만 내려 준다', async () => {
    await post('/api/scores', score('abcd-1234-secret', 'patChallenge', 10, 10_000));
    const r = await rankings('patChallenge?playerId=abcd-1234-secret');
    expect(r.entries[0]?.playerId).toBe('abcd');
    expect(r.me?.playerId).toBe('abcd');
  });

  test('기록이 없으면 me를 생략', async () => {
    expect(await rankings('patChallenge?playerId=nobody')).toEqual({ entries: [] });
  });

  test('친구 범위: 마을을 공유하지 않는 사람은 안 보인다', async () => {
    const a = ((await post('/api/villages', { playerId: 'me' })).body as { code: string }).code;
    addVillageMember(db, a, 'friend', 1);
    const b = ((await post('/api/villages', { playerId: 'stranger' })).body as { code: string })
      .code;
    addVillageMember(db, b, 'friendOfFriend', 1);
    addVillageMember(db, b, 'friend', 1);
    for (const [id, s] of [
      ['me', 10],
      ['friend', 30],
      ['stranger', 50],
      ['friendOfFriend', 40],
    ] as const) {
      await post('/api/scores', score(id, 'patChallenge', s, 10_000));
    }
    const r = await rankings('patChallenge?scope=friends&playerId=me');
    expect(r.entries.map((e) => [e.nickname, e.rank])).toEqual([
      ['주민friend', 1],
      ['주민me', 2],
    ]);
    expect(r.me).toMatchObject({ rank: 2 });
  });

  test('일일 범위는 오늘(KST) 기록만', async () => {
    useClock();
    await post('/api/scores', score('p1', 'findSeungjil', 10, 11_000));
    advance(24 * 3600 * 1000);
    await post('/api/scores', score('p2', 'findSeungjil', 20, 21_000));
    expect((await rankings('findSeungjil?period=today')).entries.map((e) => e.score)).toEqual([20]);
    expect((await rankings('findSeungjil?period=all')).entries.map((e) => e.score)).toEqual([
      10, 20,
    ]);
    expect((await rankings('findSeungjil')).entries.map((e) => e.score)).toEqual([10, 20]);
  });

  test('분신 씅질이는 누적 승수: 전체·친구, 꼬리표만, 오늘을 물어도 누적', async () => {
    const code = (
      (await post('/api/villages', { playerId: 'me00-secret' })).body as { code: string }
    ).code;
    addVillageMember(db, code, 'frnd-secret', 1);
    ['strg-secret', 'strg-secret', 'frnd-secret', 'me00-secret'].forEach((playerId, i) =>
      finishCloneMatch(db, {
        matchId: `m${i}`,
        code,
        winner: { playerId, nickname: playerId.slice(0, 4) },
        nowMs: i,
      }),
    );
    const me = { nickname: 'me00', playerId: 'me00', score: 1 };
    const friend = { nickname: 'frnd', playerId: 'frnd', score: 1 };
    const all = {
      entries: [
        { nickname: 'strg', playerId: 'strg', score: 2, rank: 1 },
        { ...friend, rank: 2 },
        { ...me, rank: 3 },
      ],
      me: { ...me, rank: 3 },
    };
    expect(await rankings('cloneSeungjil?playerId=me00-secret')).toEqual(all);
    expect(await rankings('cloneSeungjil?playerId=me00-secret&period=today')).toEqual(all);
    expect(await rankings('cloneSeungjil?scope=friends&playerId=me00-secret')).toEqual({
      entries: [
        { ...friend, rank: 1 },
        { ...me, rank: 2 },
      ],
      me: { ...me, rank: 2 },
    });
    expect(await get('/api/rankings/cloneSeungjil?scope=friends')).toMatchObject({ status: 400 });
  });

  test('잘못된 질의는 400', async () => {
    expect(await get('/api/rankings/golf')).toMatchObject({ status: 400, body: BAD });
    expect(await get('/api/rankings/flee366?scope=friends')).toMatchObject({
      status: 400,
      body: BAD,
    });
    expect(await get('/api/rankings/flee366?scope=everyone')).toMatchObject({
      status: 400,
      body: BAD,
    });
    expect(await get('/api/rankings/flee366?period=week')).toMatchObject({
      status: 400,
      body: BAD,
    });
  });
});

describe('본문·CORS', () => {
  test('잘못된 JSON은 400', async () => {
    expect(await call('POST', '/api/players', undefined, '{"playerId":')).toMatchObject({
      status: 400,
      body: BAD,
    });
  });

  test('64KB를 넘는 본문은 400', async () => {
    const big = progress('p1', {
      ownedItems: Array.from({ length: 5000 }, (_, i) => `item-${i}-xxxxxxxx`),
    });
    expect(await post('/api/players', { playerId: 'p1', progress: big })).toMatchObject({
      status: 400,
      body: BAD,
    });
  });

  test('사전 요청(OPTIONS)에 204와 허용 헤더', async () => {
    const res = await fetch(`${base}/api/players`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://192.168.0.5:5173',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('http://192.168.0.5:5173');
    expect(res.headers.get('access-control-allow-methods')).toContain('POST');
    expect(res.headers.get('access-control-allow-headers')?.toLowerCase()).toContain(
      'content-type',
    );
  });

  test('CORS_ORIGIN을 정하면 그 출처만 돌려준다', async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    await start(['https://psv.vercel.app']);
    const allowed = await fetch(`${base}/health`, {
      headers: { Origin: 'https://psv.vercel.app' },
    });
    expect(allowed.headers.get('access-control-allow-origin')).toBe('https://psv.vercel.app');
    const other = await fetch(`${base}/health`, { headers: { Origin: 'https://evil.example' } });
    expect(other.headers.get('access-control-allow-origin')).not.toBe('https://evil.example');
  });
});

test('돈을 쓴 뒤 백업 전에 자기 이전 코드를 넣어도 쓴 돈이 돌아오지 않는다', async () => {
  await post('/api/players', {
    playerId: 'p1',
    progress: progress('p1', { coin: 30, churu: 2, updatedAt: 2000 }),
  });
  const { code } = (await post('/api/players/p1/transfer-code', {})).body as { code: string };
  const localProgress = progress('p1', {
    coin: 10,
    churu: 1,
    ownedItems: ['furn_bed'],
    updatedAt: 3000,
  });
  const res = await post('/api/transfer', { code, localProgress });
  expect(res.body).toMatchObject({ progress: { coin: 10, churu: 1 } });
  expect(getPlayerProgress(db, 'p1')).toMatchObject({ coin: 10, churu: 1 });
  expect(getPlayerProgress(db, 'p1')?.ownedItems).toContain('furn_bed');
});

describe('씅코인을 모르는 옛 클라이언트', () => {
  /** 옛 클라이언트가 보내는 모양: coin이 없고 북어가 돈이다 */
  function old(playerId: string, money: number, updatedAt: number) {
    const { coin: _coin, ...rest } = progress(playerId, { bugeo: money, updatedAt });
    return rest;
  }
  const bugeoOf = (res: Res) => (res.body as { progress: PlayerProgress }).progress.bugeo;

  test('백업 → 놀고 다시 백업해도 돈이 줄지 않는다', async () => {
    const first = await post('/api/players', { playerId: 'p1', progress: old('p1', 20, 2000) });
    expect(getPlayerProgress(db, 'p1')).toMatchObject({ coin: 20, bugeo: 3 });
    expect(bugeoOf(first)).toBe(20);
    await post('/api/players', { playerId: 'p1', progress: old('p1', bugeoOf(first) + 2, 3000) });
    expect(getPlayerProgress(db, 'p1')).toMatchObject({ coin: 22, bugeo: 3 });
  });

  const homeLayout: PlayerProgress['homeLayout'] = [{ id: 'furn_plant', x: 2, z: 2, rot: 0 }];
  const homeStyle = { wall: 'wall_mint', floor: 'floor_dark', frame: 'frame_seungjil' };

  test('나중에 백업해도 서버의 간식 북어와 가구 배치를 덮지 않는다', async () => {
    const stored = progress('p1', { coin: 20, bugeo: 7, homeLayout, homeStyle });
    await post('/api/players', { playerId: 'p1', progress: stored });
    await post('/api/players', { playerId: 'p1', progress: old('p1', 22, 5000) });
    expect(getPlayerProgress(db, 'p1')).toMatchObject({
      coin: 22,
      bugeo: 7,
      homeLayout,
      homeStyle,
    });
  });

  test('이전 코드로 합칠 때도 돈을 북어로 답하고 DB에는 씅코인으로 남는다', async () => {
    await post('/api/players', {
      playerId: 'p1',
      progress: progress('p1', { coin: 30, bugeo: 1, homeLayout, homeStyle }),
    });
    const { code } = (await post('/api/players/p1/transfer-code', {})).body as { code: string };
    const res = await post('/api/transfer', { code, localProgress: old('p2', 20, 2000) });
    const saved = getPlayerProgress(db, 'p1');
    expect(saved).toMatchObject({ coin: 30, bugeo: 1, homeLayout, homeStyle });
    expect(bugeoOf(res)).toBe(saved?.coin);
  });

  test('새 클라이언트에는 저장된 진행을 그대로 답한다', async () => {
    const p = progress('p1', { coin: 20, bugeo: 5 });
    expect((await post('/api/players', { playerId: 'p1', progress: p })).body).toEqual({
      ok: true,
      progress: p,
    });
    const { code } = (await post('/api/players/p1/transfer-code', {})).body as { code: string };
    const res = await post('/api/transfer', { code, localProgress: p });
    expect(res.body).toEqual({ progress: getPlayerProgress(db, 'p1') });
    expect(bugeoOf(res)).toBe(5);
  });
});
