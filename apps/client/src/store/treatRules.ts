import { roastOf } from '@psv/game-core';
import type { ServerMessages, TreatKind } from '@psv/shared';
import type { SceneStatus } from '@/render/sandbox/sandboxRules';

export interface TreatAction {
  kind: 'treat';
  treat: TreatKind;
  /** take = 받기, eat = 한 입(모금) */
  act: 'take' | 'eat';
  label: string;
  disabled: boolean;
  hint: string | null;
}

const LABELS: Readonly<Record<TreatKind, Record<TreatAction['act'], string>>> = {
  marshmallow: { take: '마시멜로 굽기', eat: '먹기' },
  cocoa: { take: '핫초코 받기', eat: '마시기' },
};

const action = (treat: TreatKind, act: TreatAction['act']): TreatAction => ({
  kind: 'treat',
  treat,
  act,
  label: LABELS[treat][act],
  disabled: false,
  hint: null,
});

export const heldTreatAction = ({ treat }: SceneStatus): TreatAction | null =>
  treat ? action(treat, 'eat') : null;

/** 쫓기거나 씅질이를 데리고 있으면 손이 비지 않아 못 받는다(서버도 거절한다) */
export function takeTreatAction(s: SceneStatus): TreatAction | null {
  if (!s.treatSpot || s.treat || s.chased || s.exclusive) return null;
  return action(s.treatSpot, 'take');
}

/** 큰 버튼이 북어·팡팡이나 포털 차지일 때 그 위에 작게 띄울 간식 버튼. 큰 버튼이 이미 간식이면 null */
export function treatSideAction(s: SceneStatus, mainKind: string | undefined): TreatAction | null {
  return mainKind === 'treat' ? null : (heldTreatAction(s) ?? takeTreatAction(s));
}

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
