import type { CloneInput, CloneMapDef } from '@psv/shared';
import type { CloneMotion } from './motion';

/** 분신 한 마리의 머리. 몸을 직접 움직이지 못하고 사람과 같은 모양의 입력만 낸다 */
export interface CloneAi {
  /** 이번 틱에 누를 것. 틱마다 한 번 부른다 */
  think(self: Readonly<CloneMotion>): CloneInput;
}

export function createCloneAi(_map: CloneMapDef, _random: () => number): CloneAi {
  throw new Error('분신의 행동은 2단계 A가 채운다');
}
