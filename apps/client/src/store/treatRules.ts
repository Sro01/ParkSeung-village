import { roastOf } from '@psv/game-core';
import type { ServerMessages } from '@psv/shared';

const ROAST_LINES = {
  raw: '덜 구움. 아직 차가운 마시멜로다',
  golden: '노릇노릇, 완벽! 겉은 바삭 속은 쭈욱',
  burnt: '탔다… 이건 숯이다. 그래도 먹었다',
} as const;

/** 내가 먹은 뒤의 한마디. 핫초코는 마지막 모금에만 한다 */
export function treatLine({ kind, level }: ServerMessages['treatEaten']): string | null {
  if (kind === 'marshmallow') return ROAST_LINES[roastOf(level)];
  return level === 1 ? '다 마셨다. 발끝까지 따끈하다' : null;
}
