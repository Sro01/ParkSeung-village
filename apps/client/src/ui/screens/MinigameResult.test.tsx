import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { useSessionStore, type MinigameOutcome } from '@/store/session';
import type * as rankings from './Rankings';
import { MinigameResult } from './MinigameResult';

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
  bugeo: 2,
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
