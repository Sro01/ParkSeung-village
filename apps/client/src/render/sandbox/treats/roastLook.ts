import { Color } from 'three';

const STOPS = (
  [
    [0, '#fffaf0'],
    [28, '#ffeec6'],
    [50, '#f0b862'],
    [75, '#c67a34'],
    [88, '#5f351c'],
    [100, '#1c1412'],
  ] as const
).map(([at, hex]) => ({ at, color: new Color(hex) }));

/** 구워진 정도(0~100)의 겉색: 하양 → 크림 → 노릇 → 갈색 → 검정 */
export function roastColor(level: number, out: Color): Color {
  let from = STOPS[0]!;
  for (const to of STOPS) {
    if (level <= to.at)
      return out.lerpColors(from.color, to.color, (level - from.at) / (to.at - from.at || 1));
    from = to;
  }
  return out.copy(from.color);
}

const ramp = (level: number, from: number, to: number) =>
  Math.min(1, Math.max(0, (level - from) / (to - from)));

/** 구울수록 부풀다가 타면 쪼그라든다(배율) */
export const roastPuff = (level: number) =>
  1 + 0.28 * ramp(level, 10, 72) - 0.3 * ramp(level, 80, 100);

/** 타기 시작하면 나는 연기와 불꽃의 세기(0~1) */
export const roastSmoke = (level: number) => ramp(level, 74, 90);
export const roastFlame = (level: number) => ramp(level, 84, 94);
