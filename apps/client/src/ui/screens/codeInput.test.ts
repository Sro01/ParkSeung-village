import { describe, expect, it } from 'vitest';
import { codeInputProblem } from './codeInput';

describe('codeInputProblem', () => {
  it('소문자·띄어쓰기·하이픈은 그대로 받는다', () => {
    expect(codeInputProblem('abc-234', 6, '마을 코드')).toBeNull();
  });

  it('헷갈리는 글자와 허용 밖 글자를 알려 준다', () => {
    expect(codeInputProblem('AB0234', 6, '마을 코드')).toContain('0, 1, O, I, L');
    expect(codeInputProblem('AB#234', 6, '마을 코드')).toBe('코드에 쓰이지 않는 글자예요');
  });

  it('자리 수가 넘으면 이름과 함께 알려 준다', () => {
    expect(codeInputProblem('ABC2345', 6, '마을 코드')).toBe('마을 코드는 6자리예요');
    expect(codeInputProblem('ABCD23456', 8, '코드')).toBe('코드는 8자리예요');
  });
});
