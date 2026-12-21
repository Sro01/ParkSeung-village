import { createProgress, type ScoreResult } from '@psv/shared';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useProgressStore } from './progress';
import { useSessionStore } from './session';

const mocks = vi.hoisted(() => ({
  submitScore: vi.fn(),
}));

vi.mock('@/net/api', () => ({ api: { submitScore: mocks.submitScore } }));
vi.mock('./rankings', () => ({ refreshRankings: vi.fn() }));
vi.mock('@/minigames/runner', () => ({
  runMinigame: (
    _id: string,
    cb: { onStarted(): void; onFinished(r: { score: number; durationMs: number }): void },
  ) => {
    cb.onStarted();
    cb.onFinished({ score: 5, durationMs: 4000 });
    return () => undefined;
  },
}));

const accepted = (village?: ScoreResult['village']) => ({
  ok: true as const,
  data: { accepted: true, rankGlobal: 3, ...(village && { village }) },
});

async function playOnce() {
  useSessionStore.getState().startMinigame('patChallenge');
  await vi.waitFor(() => {
    const submit = useSessionStore.getState().lastOutcome?.submit;
    expect(submit).toBeDefined();
    expect(submit).not.toBe('sending');
  });
  return useSessionStore.getState().lastOutcome;
}

describe('미니게임 결과의 마을 발전도', () => {
  beforeEach(() => {
    mocks.submitScore.mockReset();
    useProgressStore.setState({
      progress: { ...createProgress('p1', '집사', 'female', 1), villageCodes: ['ABC234'] },
    });
    useSessionStore.setState({ screen: 'sandbox', room: null, lastOutcome: null });
  });
  afterEach(() => useSessionStore.getState().leaveMinigame());

  test('서버가 알려 준 판 수와 장식 이름을 보낸 마을 코드와 함께 담는다', async () => {
    mocks.submitScore.mockResolvedValue(
      accepted({ plays: 4, revealedNow: false, decorationIndex: 3 }),
    );
    const outcome = await playOnce();
    expect(mocks.submitScore.mock.calls[0]?.[0]).toMatchObject({ villageCode: 'ABC234' });
    expect(outcome?.village).toEqual({ code: 'ABC234', plays: 4, decorationName: '깃발' });
  });

  test('10판이 넘으면 장식 이름이 없다', async () => {
    mocks.submitScore.mockResolvedValue(
      accepted({ plays: 11, revealedNow: false, decorationIndex: null }),
    );
    expect((await playOnce())?.village).toEqual({
      code: 'ABC234',
      plays: 11,
      decorationName: null,
    });
  });

  test('서버가 마을을 쌓지 않았으면(구성원 아님 등) null', async () => {
    mocks.submitScore.mockResolvedValue(accepted());
    const outcome = await playOnce();
    expect(outcome?.village).toBeNull();
    expect(outcome?.villageCodeSent).toBe(true);
  });

  test('쌓을 친구 마을이 없으면 코드를 보내지 않고 null', async () => {
    useProgressStore.setState({ progress: createProgress('p1', '집사', 'female', 1) });
    mocks.submitScore.mockResolvedValue(accepted());
    const outcome = await playOnce();
    expect(mocks.submitScore.mock.calls[0]?.[0]).not.toHaveProperty('villageCode');
    expect(outcome?.village).toBeNull();
    expect(outcome?.villageCodeSent).toBe(false);
  });

  test('서버에 못 보내면(오프라인) null', async () => {
    mocks.submitScore.mockResolvedValue({ ok: false, error: 'NETWORK' });
    const outcome = await playOnce();
    expect(outcome?.submit).toBe('offline');
    expect(outcome?.village).toBeNull();
  });
});
