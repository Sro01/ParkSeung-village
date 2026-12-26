import { z } from 'zod';

// ---- 눈싸움 ----

/** 손에 쥘 수 있는 눈덩이 수. 서버는 같은 값의 토큰 버킷으로 던지기를 제한한다 */
export const SNOWBALL_MAX = 3;
/** 눈덩이 하나가 저절로 채워지는 시간 */
export const SNOWBALL_REFILL_MS = 900;
/** 맞은 뒤 이 시간 안에 SNOW_HITS_TO_FREEZE번 맞으면 눈사람이 된다 */
export const SNOW_HIT_WINDOW_MS = 10_000;
export const SNOW_HITS_TO_FREEZE = 3;
export const SNOW_FREEZE_MS = 5_000;
/** 눈사람에서 풀린 뒤 맞지 않는 시간 */
export const SNOW_IMMUNE_MS = 5_000;

// ---- 눈사람 ----

/** 굴리기 시작할 때와 다 컸을 때의 눈덩이 반지름(m) */
export const ROLL_MIN_RADIUS = 0.22;
export const ROLL_MAX_RADIUS = 0.8;
/** 1m 걸을 때마다 커지는 반지름(m) */
export const ROLL_GROWTH_PER_M = 0.025;
/** 눈덩이를 굴리는 동안의 걷기 속도 배율 */
export const ROLL_SPEED_FACTOR = 0.7;
/** 새 눈사람을 세울 수 있는 가장 작은 덩이(m). 이보다 작으면 쌓기만 된다 */
export const SNOWMAN_MIN_RADIUS = 0.3;
export const SNOWMAN_MAX_BALLS = 3;
/** 방 하나의 눈사람 수. 가득 차면 공개 채널은 떠난 사람의 것부터, 그다음 한 단짜리 가운데 오래된 것이 녹고, 없으면 새로 놓지 못한다 */
export const SNOWMEN_MAX = 16;
/** 한 사람이 방 하나에 처음 세운 눈사람 수(남의 것에 쌓은 것은 세지 않는다). 넘으면 자기 한 단짜리가 녹고, 없으면 놓지 못한다 */
export const SNOWMEN_PER_PLAYER = 4;
/** 굴리던 덩이를 이 거리 안의 눈사람에 쌓고, 이 거리에서 꾸민다(m) */
export const SNOWMAN_REACH_M = 2.2;

/** 굴리던 덩이를 놓지 못한 까닭. FULL·MINE_FULL: 방이나 내 몫이 녹일 한 단짜리도 없이 찼다, NO_SPOT: 둘레에 놓을 자리가 없다 */
export type SnowDropRejectReason = 'TOO_SMALL' | 'FULL' | 'MINE_FULL' | 'NO_SPOT';

interface SnowmanPart {
  id: string;
  name: string;
}

/** 눈사람 꾸미기. 새 모양은 여기와 클라이언트의 눈사람 모델에 더한다. 첫 항목이 "없음"(빈 id)이다 */
export const SNOWMAN_PARTS = {
  face: [
    { id: '', name: '없음' },
    { id: 'smile', name: '방긋' },
    { id: 'cat', name: '씅질이' },
    { id: 'grumpy', name: '새침' },
  ],
  hat: [
    { id: '', name: '없음' },
    { id: 'santa', name: '산타 모자' },
    { id: 'top', name: '신사 모자' },
    { id: 'catEars', name: '고양이 귀' },
    { id: 'bucket', name: '양동이' },
  ],
  scarf: [
    { id: '', name: '없음' },
    { id: 'red', name: '빨간 목도리' },
    { id: 'green', name: '초록 목도리' },
    { id: 'stripe', name: '줄무늬 목도리' },
  ],
  arms: [
    { id: '', name: '없음' },
    { id: 'twig', name: '나뭇가지' },
    { id: 'mitten', name: '벙어리장갑' },
  ],
} as const satisfies Record<string, readonly SnowmanPart[]>;
export type SnowmanSlot = keyof typeof SNOWMAN_PARTS;
export type SnowmanLook = Record<SnowmanSlot, string>;

const partSchema = (slot: SnowmanSlot) =>
  z
    .string()
    .max(16)
    .refine((id) => SNOWMAN_PARTS[slot].some((p) => p.id === id));

export const snowmanLookSchema = z.object({
  face: partSchema('face'),
  hat: partSchema('hat'),
  scarf: partSchema('scarf'),
  arms: partSchema('arms'),
});

/** 놓인 눈사람 하나. 서버 `SnowmanState`와 같은 모양이다 */
export interface Snowman extends SnowmanLook {
  id: string;
  x: number;
  z: number;
  /** 앞면이 보는 방향(라디안) */
  ry: number;
  /** 아래에서 위로 덩이 반지름(m) */
  balls: readonly number[];
  /** 만든 사람들의 닉네임(굴린 순서, 겹치지 않게) */
  builders: readonly string[];
  /** 처음 세운 사람이 지금 이 방에 있으면 그 공개 id. 이 사람만 치울 수 있다(쌓은 사람은 꾸미기만) */
  owners: readonly string[];
}
