import type { PropKind } from '@psv/shared';

/**
 * 카메라와 내 캐릭터 사이에서 몸을 가리면 반투명해지는 소품인가. 카메라는 당기지 않는다.
 * 새 소품 종류를 더하면 여기가 타입 오류로 알려 준다.
 * false = 지형(계단), 허리 높이 아래라 머리와 가슴을 가릴 수 없는 것, 뼈대뿐인 그네
 */
export const PROP_FADES: Readonly<Record<PropKind, boolean>> = {
  house_a: true,
  house_b: true,
  house_c: true,
  apt_101: true,
  tree: true,
  pine: true,
  gate_arch: true,
  minigame_gate: true,
  billboard: true,
  sign_bugeo: true,
  sign_dong101: true,
  sign_parkseung: true,
  seungjil_statue: true,
  statue: true,
  monument: true,
  pavilion: true,
  slide_tower: true,
  pillar: true,
  lamp: true,
  parking_car: true,
  exercise_walker: true,
  exercise_twister: true,
  exercise_pullup: true,
  bench: false,
  hedge: false,
  flowerbed: false,
  flowerbed_pink: false,
  planter_blue: false,
  fence: false,
  seesaw: false,
  spring_rider: false,
  sandbox: false,
  stairs: false,
  swing: false,
};
