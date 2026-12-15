import { describe, expect, test } from 'vitest';
import { checkNickname, isNicknameAllowed } from './nickname';

describe('isNicknameAllowed', () => {
  test('길이 경계: 2~10자만 통과', () => {
    expect(isNicknameAllowed('가')).toBe(false);
    expect(isNicknameAllowed('가나')).toBe(true);
    expect(isNicknameAllowed('가나다라마바사아자차')).toBe(true);
    expect(isNicknameAllowed('가나다라마바사아자차카')).toBe(false);
    expect(isNicknameAllowed('')).toBe(false);
  });

  test('앞뒤 공백은 빼고 센다', () => {
    expect(isNicknameAllowed('  가나  ')).toBe(true);
    expect(isNicknameAllowed('   가   ')).toBe(false);
    expect(isNicknameAllowed(' 가나다라마바사아자차 ')).toBe(true);
    expect(isNicknameAllowed('      ')).toBe(false);
  });

  test.each([
    '고양이집사',
    '츄르셔틀',
    'Seungjil팬',
    '북어 장인',
    'abc12',
    '시바견',
    '조조',
    '씅질이',
  ])('평범한 이름 %s는 통과', (name) => {
    expect(isNicknameAllowed(name)).toBe(true);
  });

  test.each([
    '시발',
    '씨발놈',
    '병신',
    '개새끼',
    'ㅅㅂ',
    'ㅂㅅ',
    '존나',
    '미친놈',
    'FUCK',
    'tlqkf',
  ])('금칙어 %s는 거부', (name) => {
    expect(isNicknameAllowed(name)).toBe(false);
  });

  test.each([
    '시 발',
    '시.발',
    '씨-발',
    '병_신',
    '시1발',
    'ㅅ ㅂ',
    'f.u.c.k',
    'ＦＵＣＫ',
    'ㅅㅣㅂㅏㄹ',
    '시8',
  ])('공백·특수문자·숫자를 끼워 넣거나 자모로 풀어 쓴 금칙어 %s도 거부', (name) => {
    expect(isNicknameAllowed(name)).toBe(false);
  });

  test.each(['가\n나', '가\t나', 'ab\u0000c', '가\u200b나'])(
    '제어 문자·줄바꿈 거부 (%j)',
    (name) => {
      expect(isNicknameAllowed(name)).toBe(false);
    },
  );

  test.each([
    ['한글 채움 문자', '\u3164\u3164'],
    ['초성 채움', '\u115f\u115f'],
    ['중성 채움', '\u1160\u1160'],
    ['반각 채움', '\uffa0\uffa0'],
    ['점자 빈칸', '\u2800\u2800'],
    ['폭 없는 문자', '\u200b\u200c\u200d\u2060\ufeff'],
    ['결합 문자만', '\u0301\u0302\u0303'],
    ['보이는 글자 하나 + 채움', '가\u3164\u3164'],
    ['보이는 글자 하나 + 결합 문자', 'a\u0301\u0301'],
  ])('보이지 않는 글자로 채운 이름은 거부 (%s)', (_label, name) => {
    expect(isNicknameAllowed(name)).toBe(false);
  });

  test('보이는 글자 사이에 숨은 채움 문자도 거부, 결합 문자가 붙은 보통 이름은 허용', () => {
    expect(isNicknameAllowed('가\u3164나')).toBe(false);
    expect(isNicknameAllowed('가나\u2800')).toBe(false);
    expect(isNicknameAllowed('Rene\u0301e')).toBe(true);
  });

  test('이장님 사칭은 거부', () => {
    expect(isNicknameAllowed('박씅질')).toBe(false);
    expect(isNicknameAllowed('진짜 박씅질')).toBe(false);
    expect(isNicknameAllowed('이장님')).toBe(false);
  });
});

describe('checkNickname', () => {
  test('화면이 문구를 고를 수 있게 이유를 알려 준다', () => {
    expect(checkNickname('가')).toBe('tooShort');
    expect(checkNickname('가나다라마바사아자차카')).toBe('tooLong');
    expect(checkNickname('가\n나')).toBe('invalidChar');
    expect(checkNickname('병신')).toBe('banned');
    expect(checkNickname('박씅질')).toBe('impersonation');
    expect(checkNickname(' 고양이집사 ')).toBe(null);
  });
});
