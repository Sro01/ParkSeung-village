/** 3·2·1 카운트다운. 이 동안의 탭은 세지 않는다 */
export const PAT_COUNTDOWN_MS = 3000;
/** 10초가 끝난 뒤 "끝!"을 잠깐 보여 주고 결과로 넘어간다 */
export const PAT_END_HOLD_MS = 800;

export type PatReaction = 'calm' | 'purr' | 'tailUp' | 'melt';

// 사람이 10초에 60~120번 치므로 첫 반응은 금방, 녹아내림은 초당 7번쯤 꾸준히 쳐야 닿게 둔다
export const PAT_REACTION_TAPS = { purr: 10, tailUp: 35, melt: 70 } as const;

export function reactionFor(taps: number): PatReaction {
  if (taps >= PAT_REACTION_TAPS.melt) return 'melt';
  if (taps >= PAT_REACTION_TAPS.tailUp) return 'tailUp';
  if (taps >= PAT_REACTION_TAPS.purr) return 'purr';
  return 'calm';
}

/** 만족도 게이지 0~1. 녹아내리는 순간 가득 찬다 */
export function satisfactionFor(taps: number): number {
  return Math.min(1, taps / PAT_REACTION_TAPS.melt);
}

export const PAT_REACTION_CAPTION: Readonly<Record<PatReaction, string | null>> = {
  calm: null,
  purr: '골골골…',
  tailUp: '꼬리 바짝!',
  melt: '녹아내리는 중…',
};
