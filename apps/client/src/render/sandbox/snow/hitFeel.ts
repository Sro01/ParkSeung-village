import type { Camera } from 'three';

const SHAKE_MS = 150;
// 가장 클 때도 눈에 겨우 띄는 만큼(m)
const SHAKE_M = 0.045;
const STRUCK_BUZZ_MS = 35;
const LANDED_BUZZ_MS = 12;

export interface HitFeel {
  /** 내가 맞은 횟수와 맞힌 횟수. 카메라 자리를 정한 뒤 매 프레임 부른다 */
  update(struck: number, landed: number, camera: Camera, dtMs: number): void;
}

/** 눈덩이가 오간 순간의 손맛: 맞으면 카메라가 잠깐 흔들리고 폰이 떨리고, 맞히면 폰만 아주 짧게 떨린다 */
export function createHitFeel(): HitFeel {
  const calm = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  // iOS Safari에는 진동이 없다
  const buzz = (ms: number) => void globalThis.navigator?.vibrate?.(ms);
  let seen: { struck: number; landed: number } | null = null;
  let shakeMs = 0;

  return {
    update(struck, landed, camera, dtMs) {
      // 들어오기 전에 맞힌 횟수로는 떨지 않는다
      seen ??= { struck, landed };
      if (struck > seen.struck) {
        buzz(STRUCK_BUZZ_MS);
        if (!calm) shakeMs = SHAKE_MS;
      } else if (landed > seen.landed) buzz(LANDED_BUZZ_MS);
      seen.struck = struck;
      seen.landed = landed;
      if (shakeMs <= 0) return;
      const left = shakeMs / SHAKE_MS;
      shakeMs -= dtMs;
      camera.translateX(Math.sin((1 - left) * Math.PI * 4) * SHAKE_M * left);
    },
  };
}
