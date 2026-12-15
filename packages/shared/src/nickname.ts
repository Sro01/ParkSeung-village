export const NICKNAME_MIN_LENGTH = 2;
export const NICKNAME_MAX_LENGTH = 10;

export type NicknameProblem = 'tooShort' | 'tooLong' | 'invalidChar' | 'banned' | 'impersonation';

// 기본 비속어 목록. 끼워 넣은 공백·기호·숫자는 비교 전에 지우므로 원형만 적는다.
// prettier-ignore
const BANNED_WORDS = [
  '시발', '씨발', '씨바', '씨팔', '시팔', '씨빨', '시빨', '쉬발', '씌발', '쓰발', '시벌', '씨벌', '십알', '씹',
  '좆', '존나', '졸라', '개새', '개색', '개섀', '새끼', '세끼', '병신', '븅신', '빙신', '등신',
  '미친놈', '미친년', '지랄', '염병', '엠창', '니애미', '느금', '애미', '애비', '썅', '쌍놈', '쌍년',
  '걸레', '보지', '자지', '섹스', '창녀', '닥쳐', '꺼져',
  'ㅅㅂ', 'ㅆㅂ', 'ㅂㅅ', 'ㅄ', 'ㅈㄴ', 'ㅈㄹ', 'ㅁㅊ', 'ㅅㄲ', 'ㄱㅅㄲ', 'ㅈ같',
  'fuck', 'fxck', 'shit', 'bitch', 'sibal', 'ssibal', 'tlqkf', 'qudtls', 'whssk',
];

// 숫자로 소리를 흉내 낸 것은 숫자를 지우면 사라지므로 숫자를 남긴 채로 따로 본다.
const BANNED_WITH_DIGITS = ['시8', '씨8', 'ㅅ8', 'ㅆ8', '18놈', '18년'];

// 씅질이를 부르는 애칭은 괜찮지만 이장님 본인 행세는 막는다.
const IMPERSONATION = ['박씅질', '이장님'];

// 한글 채움 문자(U+3164 등)·폭 없는 문자는 글자로 분류돼도 보이지 않는다. 점자 빈칸도 빈칸처럼 보인다.
const INVALID_CHAR = /[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u;
// 앞 글자에 얹히는 결합 문자는 보이는 글자 수에 넣지 않는다
const COMBINING_MARK = /\p{M}/u;
const NOT_LETTER = /[^\p{L}]/gu;
const NOT_LETTER_OR_DIGIT = /[^\p{L}\p{N}]/gu;
// NFKC 뒤에 홀로 남은 자모(첫소리·가운뎃소리·끝소리)
const BARE_JAMO = /[\u1100-\u11ff]/u;

// 끝소리 자모를 같은 모양의 첫소리로 바꿔, 풀어 쓴 자모와 완성형을 같은 열로 비교한다
// prettier-ignore
const FINAL_TO_INITIAL: Record<string, string> = {
  '\u11a8': '\u1100', '\u11a9': '\u1101', '\u11ab': '\u1102', '\u11ae': '\u1103',
  '\u11af': '\u1105', '\u11b7': '\u1106', '\u11b8': '\u1107', '\u11ba': '\u1109',
  '\u11bb': '\u110a', '\u11bc': '\u110b', '\u11bd': '\u110c', '\u11be': '\u110e',
  '\u11bf': '\u110f', '\u11c0': '\u1110', '\u11c1': '\u1111', '\u11c2': '\u1112',
};

function canonical(text: string): string {
  return text.normalize('NFKC').toLowerCase();
}

function lettersOnly(text: string): string {
  return canonical(text).replace(NOT_LETTER, '');
}

function lettersAndDigits(text: string): string {
  return canonical(text).replace(NOT_LETTER_OR_DIGIT, '');
}

function toJamo(text: string): string {
  return Array.from(text.normalize('NFD'), (ch) => FINAL_TO_INITIAL[ch] ?? ch).join('');
}

const bannedLetters = BANNED_WORDS.map(lettersOnly);
const bannedDigits = BANNED_WITH_DIGITS.map(lettersAndDigits);
// 초성 줄임말을 자모 열에 대면 "곳바"처럼 멀쩡한 글자의 받침과 이어져 걸리므로 완성형 낱말만 쓴다
const bannedJamo = BANNED_WORDS.filter((w) => !BARE_JAMO.test(canonical(w))).map((w) =>
  toJamo(lettersOnly(w)),
);
const impersonation = IMPERSONATION.map(lettersOnly);

function containsBanned(name: string): boolean {
  const letters = lettersOnly(name);
  if (bannedLetters.some((w) => letters.includes(w))) return true;
  const withDigits = lettersAndDigits(name);
  if (bannedDigits.some((w) => withDigits.includes(w))) return true;
  // 자모로 풀어 쓴 우회("ㅅㅣㅂㅏㄹ")는 자모가 섞인 이름에서만 본다
  if (BARE_JAMO.test(letters)) {
    const jamo = toJamo(letters);
    return bannedJamo.some((w) => jamo.includes(w));
  }
  return false;
}

export function checkNickname(name: string): NicknameProblem | null {
  const trimmed = name.trim();
  const chars = Array.from(trimmed);
  const visible = chars.filter((ch) => !COMBINING_MARK.test(ch) && !INVALID_CHAR.test(ch));
  if (visible.length < NICKNAME_MIN_LENGTH) return 'tooShort';
  if (chars.length > NICKNAME_MAX_LENGTH) return 'tooLong';
  if (INVALID_CHAR.test(trimmed)) return 'invalidChar';
  if (containsBanned(trimmed)) return 'banned';
  const letters = lettersOnly(trimmed);
  if (impersonation.some((w) => letters.includes(w))) return 'impersonation';
  return null;
}

export function isNicknameAllowed(name: string): boolean {
  return checkNickname(name) === null;
}
