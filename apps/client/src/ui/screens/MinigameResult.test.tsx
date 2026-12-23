import { MINIGAMES, type CoinTier } from '@psv/shared';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { useSessionStore, type MinigameOutcome } from '@/store/session';
import type * as rankings from './Rankings';
import { MinigameResult } from './MinigameResult';

const coinChime = vi.hoisted(() => vi.fn());
vi.mock('@/audio/audio', () => ({ coinChime }));
vi.mock('./Rankings', async (importOriginal) => ({
  ...(await importOriginal<typeof rankings>()),
  RankingList: () => null,
}));

const outcome = (patch: Partial<MinigameOutcome> = {}): MinigameOutcome => ({
  id: 'patChallenge',
  score: 30,
  durationMs: 10_000,
  previousBest: null,
  submit: 'accepted',
  newRecord: false,
  coin: 2,
  rankGlobal: 1,
  village: null,
  villageCodeSent: false,
  ...patch,
});

const villageLine = () => screen.queryByTestId('result-village')?.textContent ?? null;

describe('결과 화면의 마을 안내', () => {
  beforeAll(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });
  beforeEach(() => useSessionStore.setState({ lastOutcome: null }));
  afterEach(cleanup);

  const show = (o: MinigameOutcome) => {
    useSessionStore.setState({ lastOutcome: o });
    render(<MinigameResult />);
  };

  test('받침 없는 장식은 "가", 있는 장식은 "이"', () => {
    show(outcome({ village: { code: 'ABC234', plays: 5, decorationName: '꽃가루' } }));
    expect(villageLine()).toBe('ABC234 마을에 꽃가루가 생겼어요 (5/10)');
    cleanup();
    show(outcome({ village: { code: 'ABC234', plays: 4, decorationName: '깃발' } }));
    expect(villageLine()).toBe('ABC234 마을에 깃발이 생겼어요 (4/10)');
    cleanup();
    show(outcome({ village: { code: 'ABC234', plays: 7, decorationName: '꼬마전구 줄' } }));
    expect(villageLine()).toBe('ABC234 마을에 꼬마전구 줄이 생겼어요 (7/10)');
    cleanup();
    show(outcome({ village: { code: 'ABC234', plays: 1, decorationName: '화단' } }));
    expect(villageLine()).toBe('ABC234 마을에 화단이 생겼어요 (1/10)');
  });

  test('10판 이후에는 발전도 +1, 101은 어디에도 없다', () => {
    show(outcome({ village: { code: 'ABC234', plays: 12, decorationName: null } }));
    expect(villageLine()).toBe('ABC234 마을 발전도 +1');
    expect(document.body.textContent).not.toContain('101');
  });

  test('보낼 친구 마을이 없었으면 만들기를 권한다', () => {
    show(outcome({ village: null, villageCodeSent: false }));
    expect(villageLine()).toBe('친구 마을을 만들면 판마다 마을이 꾸며져요');
  });

  test('마을 코드를 보냈는데 서버가 쌓지 않았으면 마을 줄을 숨긴다', () => {
    show(outcome({ village: null, villageCodeSent: true }));
    expect(villageLine()).toBeNull();
  });

  test('정산 전이나 오프라인·거부일 때는 마을 안내를 띄우지 않는다', () => {
    for (const submit of ['sending', 'offline', 'rejected'] as const) {
      show(outcome({ submit }));
      expect(villageLine()).toBeNull();
      cleanup();
    }
  });
});

describe('결과 화면의 씅코인', () => {
  beforeEach(() => coinChime.mockClear());
  afterEach(cleanup);

  const show = (patch: Partial<MinigameOutcome>) => {
    cleanup();
    useSessionStore.setState({ lastOutcome: outcome(patch) });
    render(<MinigameResult />);
  };
  const coinLine = () => screen.getByTestId('result-coin').textContent;
  const tiers = () =>
    Array.from(screen.getByRole('list', { name: '씅코인 기준' }).children, (li) =>
      li.textContent?.replace('·', ''),
    );

  test('0개면 +0과 기준만 보이고 ✓도 소리도 없다', () => {
    show({ score: 30, coin: 0 });
    expect(coinLine()).toBe('🪙 +0');
    expect(tiers()).toEqual(['150회 1개', '250회 2개', '400회 3개']);
    expect(coinChime).not.toHaveBeenCalled();
  });

  test.each([
    [215, 1, ['150회 1개 ✓', '250회 2개', '400회 3개']],
    [250, 2, ['150회 1개', '250회 2개 ✓', '400회 3개']],
    [431, 3, ['150회 1개', '250회 2개', '400회 3개 ✓']],
  ])('%i회는 받은 %i개의 칸 하나에만 ✓', (score, coin, expected) => {
    show({ score, coin });
    expect(coinLine()).toBe(`🪙 +${coin}`);
    expect(tiers()).toEqual(expected);
    expect(coinChime).toHaveBeenCalledTimes(1);
  });

  test('기준 문구는 게임 단위에 맞춘다(찾기는 "이내")', () => {
    show({ id: 'flee366', score: 210, coin: 2 });
    expect(tiers()).toEqual(['200일 2개 ✓', '500일 4개', '900일 6개']);
    show({ id: 'findSeungjil', score: 33.21, coin: 2 });
    expect(tiers()).toEqual(['90초 이내 1개', '45초 이내 2개 ✓', '20초 이내 3개']);
    // 시간 초과(180초)
    show({ id: 'findSeungjil', score: 180, coin: 0 });
    expect(coinLine()).toBe('🪙 +0');
    expect(tiers()).toEqual(['90초 이내 1개', '45초 이내 2개', '20초 이내 3개']);
  });

  test('기준 문구는 MINIGAMES에서 만든다', () => {
    const first = MINIGAMES.patChallenge.coinTiers[0] as CoinTier;
    const before = first.score;
    first.score = 123;
    show({ coin: 0 });
    expect(tiers()[0]).toBe('123회 1개');
    first.score = before;
  });

  test('전송 중·거른 판은 +N 대신 -이고 ✓가 없다. 오프라인은 그대로 받는다', () => {
    for (const submit of ['sending', 'rejected'] as const) {
      show({ submit, score: 500, coin: 0 });
      expect(coinLine()).toBe('🪙 -');
      expect(document.body.textContent).not.toContain('✓');
    }
    expect(screen.getByRole('status').textContent).toBe('기록이 인정되지 않았어요');
    show({ submit: 'offline', score: 260, coin: 2 });
    expect(coinLine()).toBe('🪙 +2');
    expect(tiers()[1]).toBe('250회 2개 ✓');
  });
});
