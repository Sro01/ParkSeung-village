/** 화면 높이만큼 끌면 반 바퀴 돈다 */
const RADIANS_PER_SCREEN_HEIGHT = Math.PI;

/** 드래그 변위(px) → 카메라 회전량. 오른쪽으로 끌면 yaw 감소(시야가 오른쪽으로), 아래로 끌면 pitch 증가(더 내려다봄). */
export function dragToCameraDelta(
  dx: number,
  dy: number,
  viewportHeight: number,
): { yaw: number; pitch: number } {
  const k = RADIANS_PER_SCREEN_HEIGHT / Math.max(1, viewportHeight);
  return { yaw: -dx * k, pitch: dy * k };
}
