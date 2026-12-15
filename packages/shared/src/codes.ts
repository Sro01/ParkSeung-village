// 혼동되는 0·1·O·I·L을 뺀 문자만 쓴다.
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const VILLAGE_CODE_LENGTH = 6;
export const TRANSFER_CODE_LENGTH = 8;

// 혼동 문자를 비슷한 글자로 바꿔 주지 않는다: 다른 마을로 몰래 들어가는 일을 막는다.
export function normalizeCode(input: string, length: number): string | null {
  const code = input.toUpperCase().replace(/[\s-]/g, '');
  if (code.length !== length) return null;
  for (const ch of code) if (!CODE_ALPHABET.includes(ch)) return null;
  return code;
}

export function generateCode(length: number, rand: () => number): string {
  let code = '';
  for (let i = 0; i < length; i++) {
    const index = Math.min(CODE_ALPHABET.length - 1, Math.floor(rand() * CODE_ALPHABET.length));
    code += CODE_ALPHABET[index] ?? '';
  }
  return code;
}
