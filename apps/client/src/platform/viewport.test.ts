import { describe, expect, it } from 'vitest';
import { computeViewportSize, isPortrait } from './viewport';

const win = { innerWidth: 844, innerHeight: 390 };

describe('computeViewportSize', () => {
  it('visualViewport가 없으면 창 크기를 쓴다', () => {
    expect(computeViewportSize(null, win)).toEqual({ width: 844, height: 390 });
  });

  it('주소창이 접혀 보이는 영역이 바뀌면 그 크기를 반올림해 쓴다', () => {
    expect(computeViewportSize({ width: 843.6, height: 352.4, scale: 1 }, win)).toEqual({
      width: 844,
      height: 352,
    });
  });

  it('확대된 상태의 visualViewport는 레이아웃 크기로 쓰지 않는다', () => {
    expect(computeViewportSize({ width: 422, height: 195, scale: 2 }, win)).toEqual({
      width: 844,
      height: 390,
    });
  });

  it('크기가 0이 되는 순간에도 최소 1px을 돌려준다', () => {
    expect(
      computeViewportSize({ width: 0, height: 0, scale: 1 }, { innerWidth: 0, innerHeight: 0 }),
    ).toEqual({
      width: 1,
      height: 1,
    });
  });
});

describe('isPortrait', () => {
  it('높이가 너비보다 크면 세로다', () => {
    expect(isPortrait({ width: 390, height: 844 })).toBe(true);
    expect(isPortrait({ width: 844, height: 390 })).toBe(false);
    expect(isPortrait({ width: 500, height: 500 })).toBe(false);
  });
});
