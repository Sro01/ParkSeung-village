import { APPEASE_PAT_TAPS, APPEASE_PAT_WINDOW_MS } from '@psv/shared';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { PAT_START_WAIT_MS, PatMash } from './PatMash';

let clock = 0;
const now = () => clock;

function setup() {
  const onSuccess = vi.fn();
  const onFail = vi.fn();
  render(<PatMash onSuccess={onSuccess} onFail={onFail} now={now} />);
  const area = screen.getByTestId('pat-mash');
  let id = 1;
  const tap = (pointerId = id++) => act(() => void fireEvent.pointerDown(area, { pointerId }));
  return { onSuccess, onFail, tap };
}

/** 시계와 타이머를 함께 민다 */
function advance(ms: number) {
  clock += ms;
  act(() => void vi.advanceTimersByTime(ms));
}

describe('PatMash', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clock = 1000;
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  test('3초 안에 10번 두드리면 onSuccess(탭 수·걸린 시간)', () => {
    const { onSuccess, onFail, tap } = setup();
    for (let i = 0; i < APPEASE_PAT_TAPS; i++) {
      tap();
      advance(250);
    }
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onFail).not.toHaveBeenCalled();
    const result = onSuccess.mock.calls[0]?.[0] as { taps: number; windowMs: number };
    expect(result.taps).toBe(APPEASE_PAT_TAPS);
    expect(result.windowMs).toBeLessThanOrEqual(APPEASE_PAT_WINDOW_MS);
    // 끝난 뒤의 탭은 세지 않는다
    tap();
    advance(APPEASE_PAT_WINDOW_MS);
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onFail).not.toHaveBeenCalled();
  });

  test('9번이면 3초가 지나 onFail', () => {
    const { onSuccess, onFail, tap } = setup();
    for (let i = 0; i < APPEASE_PAT_TAPS - 1; i++) {
      tap();
      advance(100);
    }
    advance(APPEASE_PAT_WINDOW_MS);
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(onFail.mock.calls[0]?.[0]).toEqual({
      taps: APPEASE_PAT_TAPS - 1,
      windowMs: APPEASE_PAT_WINDOW_MS,
    });
  });

  test('3초 창은 첫 탭부터 센다: 늦게 시작해도 3초 안이면 성공', () => {
    const { onSuccess, tap } = setup();
    advance(2500);
    for (let i = 0; i < APPEASE_PAT_TAPS; i++) {
      tap();
      advance(200);
    }
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  test('한 번도 두드리지 않으면 기다리다 onFail(0탭)', () => {
    const { onFail } = setup();
    advance(PAT_START_WAIT_MS + 10);
    expect(onFail).toHaveBeenCalledTimes(1);
    expect((onFail.mock.calls[0]?.[0] as { taps: number }).taps).toBe(0);
  });

  test('여러 손가락이 동시에 닿으면 손가락마다 한 번씩 센다', () => {
    const { onSuccess, tap } = setup();
    for (let i = 0; i < APPEASE_PAT_TAPS / 2; i++) {
      tap(100 + i * 2);
      tap(101 + i * 2);
      advance(200);
    }
    expect(onSuccess).toHaveBeenCalledTimes(1);
    // 서버의 "초당 20탭" 검사를 넘지 않게 걸린 시간을 적어도 탭 수 × 50ms로 보고한다
    const result = onSuccess.mock.calls[0]?.[0] as { taps: number; windowMs: number };
    expect(result.windowMs).toBeGreaterThanOrEqual(result.taps * 50);
  });

  test('큰 버튼을 눌러도 한 번만 센다', () => {
    const { onSuccess } = setup();
    const button = screen.getByRole('button', { name: '팡팡!' });
    for (let i = 0; i < APPEASE_PAT_TAPS; i++) {
      act(() => void fireEvent.pointerDown(button, { pointerId: i + 1 }));
      advance(100);
    }
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });
});
