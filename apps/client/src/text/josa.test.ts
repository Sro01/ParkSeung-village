import { describe, expect, it } from 'vitest';
import { josaIGa } from './josa';

describe('josaIGa', () => {
  it('받침이 있으면 "이", 없으면 "가", 한글이 아니면 "이(가)"', () => {
    expect(josaIGa('화단')).toBe('이');
    expect(josaIGa('풍선 다발')).toBe('이');
    expect(josaIGa('깃발')).toBe('이');
    expect(josaIGa('전광판 사진 교체')).toBe('가');
    expect(josaIGa('꽃가루')).toBe('가');
    expect(josaIGa('LED')).toBe('이(가)');
  });
});
