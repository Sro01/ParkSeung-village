/** 받침이 있으면 "이", 없으면 "가"(한글이 아니면 "이(가)") */
export function josaIGa(word: string): string {
  const last = word.trimEnd().at(-1);
  const code = last ? last.charCodeAt(0) - 0xac00 : -1;
  if (code < 0 || code > 11171) return '이(가)';
  return code % 28 === 0 ? '가' : '이';
}
