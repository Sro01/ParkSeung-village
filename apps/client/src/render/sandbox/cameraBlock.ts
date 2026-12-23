// HUD가 sandboxRules를 거쳐 이 파일을 처음부터 받는다. three를 쓰는 모양·판정은 occlusion.ts에 둔다
import type { PropKind } from '@psv/shared';

/**
 * 소품이 카메라와 내 캐릭터 사이에 왔을 때 하는 일. 새 소품 종류를 더하면 여기가 타입 오류로 알려 준다.
 * fade = 소품을 반투명하게(propFader), pull = 카메라를 그 앞으로 당긴다(createCameraOccluder),
 * ignore = 지형(계단)이거나 1m 이하거나 뼈대뿐이라 그대로 둔다. 1.5m까지 당기면 카메라가 울타리보다 낮아져 캐릭터가 울타리 살 사이로 보인다
 */
export const PROP_CAMERA_BLOCK: Readonly<Record<PropKind, 'fade' | 'pull' | 'ignore'>> = {
  house_a: 'fade',
  house_b: 'fade',
  house_c: 'fade',
  tree: 'fade',
  pine: 'fade',
  gate_arch: 'fade',
  minigame_gate: 'fade',
  billboard: 'fade',
  sign_bugeo: 'fade',
  seungjil_statue: 'fade',
  pavilion: 'fade',
  slide_tower: 'fade',
  apt_101: 'fade',
  lamp: 'pull',
  bench: 'pull',
  sign_dong101: 'pull',
  sign_parkseung: 'pull',
  parking_car: 'pull',
  pillar: 'pull',
  statue: 'pull',
  monument: 'pull',
  hedge: 'pull',
  flowerbed_pink: 'pull',
  seesaw: 'pull',
  spring_rider: 'pull',
  exercise_walker: 'pull',
  exercise_twister: 'pull',
  exercise_pullup: 'pull',
  // 뼈대가 20cm보다 가늘어 어디서 봐도 캐릭터가 보인다
  swing: 'ignore',
  sandbox: 'ignore',
  stairs: 'ignore',
  fence: 'ignore',
  flowerbed: 'ignore',
  planter_blue: 'ignore',
};

/** 시선 위로 거리에 비례해 넓혀 보는 정도(카메라 바로 위에 걸린 것이 화면 위쪽을 덮지 않게) */
export const UPWARD_CONE = 0.12;
