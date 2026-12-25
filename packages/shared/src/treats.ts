export const TREAT_KINDS = ['marshmallow', 'cocoa'] as const;
export type TreatKind = (typeof TREAT_KINDS)[number];

/** 모닥불 가운데에서 이 거리 안이면 마시멜로를 꺼내고, 이 안에 있는 동안만 구워진다(m) */
export const FIRE_RADIUS = 3.2;
/** 핫초코 자리에서 이 거리 안이면 한 잔 받는다(m) */
export const COCOA_RADIUS = 2.5;
/** 날것에서 까맣게 탈 때까지 */
export const ROAST_MS = 12_000;
/** 구워진 정도(0~100)가 이 사이면 노릇노릇하다 */
export const ROAST_GOLDEN = { from: 50, to: 75 } as const;
/** 핫초코 한 잔의 모금 수 */
export const COCOA_SIPS = 5;
