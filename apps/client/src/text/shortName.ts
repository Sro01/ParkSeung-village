/** 좁은 자리에 쓰는 닉네임: max 글자를 넘으면 잘라 "…"을 붙인다 */
export function shortName(name: string, max: number): string {
  const chars = Array.from(name);
  return chars.length <= max ? name : `${chars.slice(0, max).join('')}…`;
}
