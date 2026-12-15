import { describe, expect, test } from 'vitest';
import {
  CODE_ALPHABET,
  TRANSFER_CODE_LENGTH,
  VILLAGE_CODE_LENGTH,
  generateCode,
  normalizeCode,
} from './codes';

describe('normalizeCode', () => {
  test('코드 정규화: 소문자·공백·하이픈 허용, 혼동 문자 거부', () => {
    expect(normalizeCode(' ab-c 23d ', 6)).toBe('ABC23D');
    expect(normalizeCode('ABC0DE', 6)).toBe(null);
    expect(normalizeCode('ABC23', 6)).toBe(null);
  });

  test.each(['0', 'O', 'o', '1', 'I', 'i', 'L', 'l'])(
    '혼동 문자 %s가 섞이면 다른 코드로 바꾸지 않고 거부',
    (ch) => {
      expect(normalizeCode(`ABC${ch}DE`, VILLAGE_CODE_LENGTH)).toBe(null);
    },
  );

  test.each(['abßde', 'abſde', 'abﬀde', 'ＡＢＣ２３Ｄ', 'ABC２3D', '가나다라마바', 'ABCİ3D'])(
    '대문자화하면 알파벳 문자로 바뀌는 비ASCII 문자 %s는 거부',
    (input) => {
      expect(normalizeCode(input, VILLAGE_CODE_LENGTH)).toBe(null);
    },
  );

  test('탭·줄바꿈 같은 공백도 지움', () => {
    expect(normalizeCode('\tab\nc-23d\r', 6)).toBe('ABC23D');
  });

  test('8자리 이전 코드', () => {
    expect(normalizeCode('wxyz-2345', TRANSFER_CODE_LENGTH)).toBe('WXYZ2345');
    expect(normalizeCode('WXYZ2345', VILLAGE_CODE_LENGTH)).toBe(null);
    expect(normalizeCode('ABC23D', TRANSFER_CODE_LENGTH)).toBe(null);
  });

  test('빈 문자열·공백만·길이 초과·알파벳 밖 문자는 null', () => {
    expect(normalizeCode('', 6)).toBe(null);
    expect(normalizeCode('   - ', 6)).toBe(null);
    expect(normalizeCode('ABC23DE', 6)).toBe(null);
    expect(normalizeCode('ABC_3D', 6)).toBe(null);
    expect(normalizeCode('가나다라마바', 6)).toBe(null);
  });
});

// shared는 game-core에 기대지 않으므로 테스트용 결정적 난수를 따로 둔다.
const lcg = (seed: number): (() => number) => {
  let s = seed;
  return () => {
    s = (s * 1_103_515_245 + 12_345) % 2_147_483_648;
    return s / 2_147_483_648;
  };
};

describe('generateCode', () => {
  test('지정 길이, 알파벳 안의 문자만, normalizeCode를 그대로 통과', () => {
    const rand = lcg(7);
    for (const length of [VILLAGE_CODE_LENGTH, TRANSFER_CODE_LENGTH]) {
      for (let i = 0; i < 200; i++) {
        const code = generateCode(length, rand);
        expect(code).toHaveLength(length);
        for (const ch of code) expect(CODE_ALPHABET).toContain(ch);
        expect(normalizeCode(code, length)).toBe(code);
      }
    }
  });

  test('난수 양 끝값도 알파벳 안', () => {
    expect(generateCode(3, () => 0)).toBe(CODE_ALPHABET[0]!.repeat(3));
    const last = CODE_ALPHABET[CODE_ALPHABET.length - 1]!;
    expect(generateCode(3, () => 0.999_999_999)).toBe(last.repeat(3));
    expect(generateCode(3, () => 1)).toBe(last.repeat(3));
  });
});
