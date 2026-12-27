import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoomHandle } from '@/net/room';
import { EMPTY_STATUS, type SceneStatus } from '@/render/sandbox/sandboxRules';
import { decideAction } from './catFlow';
import { treatLine, treatSideAction } from './treatRules';
import { bindRoastGauge, bindTreats, drawRoast, pressTreat } from './treats';

const status = (patch: Partial<SceneStatus> = {}): SceneStatus => ({ ...EMPTY_STATUS, ...patch });
const ctx = {
  bugeo: 2,
  coin: 2,
  chasePatReady: false,
  statueReady: false,
  house: null,
  claiming: false,
};
/** [큰 버튼, 그 위 작은 간식 버튼]의 글자 */
const buttons = (patch: Partial<SceneStatus>) => {
  const s = status(patch);
  const main = decideAction(s, ctx);
  return [main?.label, treatSideAction(s, main?.kind)?.label];
};

describe('간식 버튼', () => {
  it('자리에 따라 받고, 들고 있으면 어디서나 먹는다. 앉아 있어도 같다', () => {
    for (const seated of [false, true]) {
      expect(buttons({ treatSpot: 'marshmallow', seated })).toEqual(['마시멜로 굽기', undefined]);
      expect(buttons({ treatSpot: 'cocoa', seated })).toEqual(['핫초코 받기', undefined]);
      expect(buttons({ treat: 'marshmallow', seated })).toEqual(['먹기', undefined]);
      expect(buttons({ treat: 'cocoa', treatSpot: 'marshmallow', seated })).toEqual([
        '마시기',
        undefined,
      ]);
    }
  });

  it('추격·요구·포털이 먼저이고, 밀려난 간식 버튼은 작게 남는다', () => {
    const cat = { nearCat: true } as const;
    expect(buttons({ ...cat, demandedMe: true, treat: 'marshmallow' })).toEqual([
      '북어 드리기',
      '먹기',
    ]);
    expect(buttons({ portal: 'parkseung', treat: 'cocoa' })).toEqual(['박승마을로', '마시기']);
    expect(buttons({ ...cat, treat: 'marshmallow' })).toEqual(['먹기', undefined]);
    expect(buttons({ ...cat, treatSpot: 'marshmallow' })).toEqual(['마시멜로 굽기', undefined]);
  });

  it('쫓기거나 씅질이를 데리고 있으면 받을 수 없다', () => {
    expect(buttons({ treatSpot: 'marshmallow', chased: true })).toEqual([undefined, undefined]);
    expect(buttons({ treatSpot: 'marshmallow', exclusive: 'hold' })).toEqual([
      undefined,
      undefined,
    ]);
  });
});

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
    const base = { kind: 'treat', treat: 'marshmallow', label: '', disabled: false, hint: null };
    const press = (act: 'take' | 'eat') => pressTreat({ ...base, act } as never);
    press('take');
    press('eat');
    expect(send.mock.calls).toEqual([['takeTreat', { kind: 'marshmallow' }]]);
    vi.advanceTimersByTime(600);
    press('eat');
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
