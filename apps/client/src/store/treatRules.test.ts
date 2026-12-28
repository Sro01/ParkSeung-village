import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoomHandle } from '@/net/room';
import { treatLine } from './treatRules';
import { bindRoastGauge, bindTreats, drawRoast, eatTreat, justAte, takeTreat } from './treats';

describe('간식 저장소', () => {
  let eaten: (m: unknown) => void;
  const send = vi.fn();
  const toast = vi.fn();
  let unbind: () => void;
  beforeEach(() => {
    vi.useFakeTimers({ now: 10_000, toFake: ['performance'] });
    send.mockClear();
    toast.mockClear();
    unbind = bindTreats(
      {
        sessionId: 'me',
        send,
        onEvent: (_: string, cb: typeof eaten) => {
          eaten = cb;
          return () => undefined;
        },
      } as unknown as RoomHandle,
      toast,
    );
  });
  afterEach(() => {
    unbind();
    vi.useRealTimers();
  });

  it('받기를 연타해도 날것을 바로 먹지 않는다', () => {
    takeTreat('marshmallow');
    eatTreat();
    expect(send.mock.calls).toEqual([['takeTreat', { kind: 'marshmallow' }]]);
    vi.advanceTimersByTime(600);
    eatTreat();
    expect(send).toHaveBeenLastCalledWith('eatTreat', {});
  });

  it('내가 먹었을 때만 구운 정도에 맞는 한마디를 한다. 핫초코는 마지막 모금에만', () => {
    eaten({ from: 'b', kind: 'marshmallow', level: 60 });
    expect(toast).not.toHaveBeenCalled();
    eaten({ from: 'me', kind: 'marshmallow', level: 60 });
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('완벽'));
    expect(treatLine({ from: 'me', kind: 'marshmallow', level: 10 })).toContain('덜');
    expect(treatLine({ from: 'me', kind: 'marshmallow', level: 100 })).toContain('탔다');
    expect(treatLine({ from: 'me', kind: 'cocoa', level: 5 })).toBeNull();
    expect(treatLine({ from: 'me', kind: 'cocoa', level: 1 })).not.toBeNull();
  });

  it('무엇이든 내가 먹은 때부터 1초만 막 먹은 것으로 친다. 더 눌러도 늘어나지 않는다', () => {
    for (const kind of ['marshmallow', 'cocoa']) {
      vi.advanceTimersByTime(5000);
      eaten({ from: 'b', kind, level: 1 });
      expect(justAte()).toBe(false);
      eaten({ from: 'me', kind, level: 1 });
      vi.advanceTimersByTime(900);
      eatTreat();
      expect(justAte()).toBe(true);
      vi.advanceTimersByTime(100);
      expect(justAte()).toBe(false);
    }
  });

  it('게이지는 구운 정도만큼 바늘을 밀고 구간 이름을 바꾼다', () => {
    const root = document.createElement('div');
    const needle = document.createElement('div');
    const caption = document.createElement('p');
    const off = bindRoastGauge({ root, needle, caption });
    drawRoast(20);
    expect([root.dataset.roast, caption.textContent]).toEqual(['raw', '굽는 중']);
    drawRoast(60);
    expect(needle.style.transform).toBe('translateX(60%)');
    expect([root.dataset.roast, caption.textContent]).toEqual(['golden', '노릇노릇!']);
    off();
    drawRoast(90);
    expect(root.dataset.roast).toBe('golden');
  });
});
