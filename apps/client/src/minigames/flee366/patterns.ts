/** 장애물 종류와 미리 짜 둔 줄 묶음(패턴). 새 패턴은 PATTERNS에 한 줄 더하면 되고, 통과 가능 검사는 course.test.ts가 모두 훑는다 */

export type ObstacleKind = 'pot' | 'crate' | 'bench' | 'banner' | 'bike';
export type Lane = 0 | 1 | 2;
export type Lanes = readonly [ObstacleKind | null, ObstacleKind | null, ObstacleKind | null];

/** clearBy: 같은 레인에서 지나는 방법(none이면 비켜야 한다). halfDepth: 닿는 앞뒤 범위의 절반(m, 모양 + 몸 두께) */
export const OBSTACLES: Readonly<
  Record<ObstacleKind, { clearBy: 'jump' | 'slide' | 'none'; halfDepth: number }>
> = {
  pot: { clearBy: 'jump', halfDepth: 0.6 },
  crate: { clearBy: 'jump', halfDepth: 0.6 },
  bench: { clearBy: 'none', halfDepth: 0.55 },
  // 일어서며 높아지는 머리·모자가 현수막 뒤로 다 빠져나오는 거리(모델로 재면 0.53m)까지 누워 있게 한다
  banner: { clearBy: 'slide', halfDepth: 0.6 },
  bike: { clearBy: 'none', halfDepth: 0.55 },
};

export const OBSTACLE_KINDS = Object.keys(OBSTACLES) as readonly ObstacleKind[];

export interface PatternRow {
  /** 앞줄과의 간격(초). 첫 줄은 패턴 사이 쉬는 시간이 정하므로 없다 */
  after?: number;
  lanes: Lanes;
  /** 자전거가 처음 서 있는 옆 레인. 주민이 다가오면 lanes의 bike 자리로 건너간다 */
  bikeFrom?: Lane;
  /** 이 줄과 다음 줄 사이에 북어가 나올 차례면 놓을 레인 */
  bugeo?: Lane;
}

export interface PatternDef {
  id: string;
  /** 이 날수부터 나온다 */
  minDays: number;
  /** 첫 줄은 어느 레인에서 와도 지나갈 수 있어야 한다 */
  rows: readonly PatternRow[];
}

const _ = null;
const P = 'pot';
const C = 'crate';
const B = 'bench';
const N = 'banner';
const K = 'bike';

export const PATTERNS: readonly PatternDef[] = [
  { id: 'dodge', minDays: 0, rows: [{ lanes: [_, B, _] }] },
  { id: 'hop', minDays: 0, rows: [{ lanes: [P, C, P] }] },
  { id: 'duck', minDays: 0, rows: [{ lanes: [N, N, N] }] },
  {
    id: 'zigzag',
    minDays: 0,
    rows: [
      { lanes: [_, B, _] },
      { after: 1.4, lanes: [B, _, B] },
      { after: 1.4, lanes: [_, B, _] },
    ],
  },
  {
    id: 'jumpThenSlide',
    minDays: 0,
    rows: [{ lanes: [C, P, C] }, { after: 1.4, lanes: [N, N, N] }],
  },
  {
    id: 'twoLaneBlock',
    minDays: 60,
    rows: [
      { lanes: [B, _, B], bugeo: 2 },
      { after: 1.2, lanes: [B, B, _] },
      { after: 1.2, lanes: [C, _, B] },
    ],
  },
  {
    id: 'slideThenJump',
    minDays: 60,
    rows: [{ lanes: [N, N, N] }, { after: 1.2, lanes: [P, C, P] }],
  },
  {
    id: 'pickYourWay',
    minDays: 60,
    rows: [
      { lanes: [C, B, _] },
      { after: 1.2, lanes: [_, B, N] },
      { after: 1.2, lanes: [B, _, P] },
    ],
  },
  {
    id: 'bikeCross',
    minDays: 120,
    rows: [
      { lanes: [_, K, _], bikeFrom: 0 },
      { after: 1.2, lanes: [B, _, B] },
    ],
  },
  {
    id: 'bikeCutIn',
    minDays: 120,
    rows: [
      { lanes: [K, _, B], bikeFrom: 1 },
      { after: 1.2, lanes: [P, C, P] },
    ],
  },
  {
    id: 'bannerRun',
    minDays: 180,
    rows: [
      { lanes: [N, N, N] },
      { after: 1.05, lanes: [_, B, _] },
      { after: 1.05, lanes: [N, N, N] },
    ],
  },
  {
    id: 'corridor',
    minDays: 180,
    rows: [
      { lanes: [B, _, B] },
      { after: 1.05, lanes: [B, C, B] },
      { after: 1.05, lanes: [B, N, B] },
    ],
  },
  {
    id: 'hopIntoBike',
    minDays: 270,
    rows: [{ lanes: [P, C, P] }, { after: 1.05, lanes: [_, K, _], bikeFrom: 2 }],
  },
  {
    id: 'sideHop',
    minDays: 270,
    rows: [
      { lanes: [_, B, C] },
      { after: 1, lanes: [B, _, N], bugeo: 1 },
      { after: 1, lanes: [C, P, C] },
    ],
  },
  {
    id: 'doubleJump',
    minDays: 366,
    rows: [{ lanes: [P, P, P] }, { after: 0.95, lanes: [C, C, C] }],
  },
  {
    id: 'bikeAndBanner',
    minDays: 366,
    rows: [
      { lanes: [N, N, N] },
      { after: 1, lanes: [_, K, _], bikeFrom: 0 },
      { after: 1, lanes: [N, N, N] },
    ],
  },
  {
    id: 'rush',
    minDays: 366,
    rows: [
      { lanes: [C, C, C] },
      { after: 0.95, lanes: [N, N, N] },
      { after: 0.95, lanes: [P, P, P] },
    ],
  },
  {
    id: 'twinBikes',
    minDays: 366,
    rows: [
      { lanes: [K, _, B], bikeFrom: 1 },
      { after: 1, lanes: [_, K, B], bikeFrom: 0 },
      { after: 1, lanes: [B, _, C] },
    ],
  },
];

/** 좌우를 뒤집은 패턴. 데이터 하나로 두 가지 배치가 나온다 */
export function mirrorPattern(p: PatternDef): PatternDef {
  const flip = (l: Lane) => (2 - l) as Lane;
  return {
    ...p,
    rows: p.rows.map((r) => ({
      ...r,
      lanes: [r.lanes[2], r.lanes[1], r.lanes[0]] as const,
      ...(r.bikeFrom !== undefined && { bikeFrom: flip(r.bikeFrom) }),
      ...(r.bugeo !== undefined && { bugeo: flip(r.bugeo) }),
    })),
  };
}
