import { CODE_ALPHABET } from '@psv/shared';

const CONFUSING = /[01OIL]/;

/** 서버가 안 닿을 때 마을 입장·이전 코드가 함께 쓰는 안내 */
export const NETWORK_ERROR_MESSAGE = '서버에 연결하지 못했어요. 잠시 뒤 다시 해 주세요';

/** 코드 입력 중 안내(형식만). 정규화는 normalizeCode, 존재 여부는 서버가 판단한다 */
export function codeInputProblem(input: string, length: number, name: string): string | null {
  const typed = input.toUpperCase().replace(/[\s-]/g, '');
  if (CONFUSING.test(typed)) return '0, 1, O, I, L은 코드에 쓰이지 않는 글자예요';
  if ([...typed].some((ch) => !CODE_ALPHABET.includes(ch))) return '코드에 쓰이지 않는 글자예요';
  if (typed.length > length) return `${name}는 ${length}자리예요`;
  return null;
}
