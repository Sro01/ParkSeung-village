const HOP_MS = 380;
/** 두 높이를 잇는 선 위로 솟는 정도(m) */
const HOP_ARC = 0.25;

/** 딛는 높이가 바뀌면 포물선으로 뛰어오르내린다. 처음 값은 그대로 받는다. 매 프레임 부른다 */
export function createPerchHop(): (target: number, dtMs: number) => number {
  let from: number | null = null;
  let to = 0;
  let y = 0;
  let elapsed = HOP_MS;
  return (target, dtMs) => {
    if (from === null) {
      from = to = y = target;
    } else if (target !== to) {
      from = y;
      to = target;
      elapsed = 0;
    }
    elapsed = Math.min(HOP_MS, elapsed + dtMs);
    const t = elapsed / HOP_MS;
    y = from + (to - from) * t + HOP_ARC * 4 * t * (1 - t);
    return y;
  };
}
