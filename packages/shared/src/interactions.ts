import type { CatStateName, InteractionId } from './ids';

export interface InteractionDef {
  id: InteractionId;
  label: string;
  /** 씅질이 메뉴 칸에 쓰는 짧은 이름 */
  shortLabel: string;
  /** 독점을 그만하는 칸의 이름. 없으면 "(짧은 이름) 그만" */
  stopLabel?: string;
  minLevel: number;
  exclusive: boolean;
  durationMs: number;
  affinity: number;
  dailyLimit: number;
  needsItem: 'bugeo' | 'churu' | null;
  /** 씅질이가 들어갈 상태. 독점이면 follow(곁에서 따라 걷기)·held(대상 위치에 붙기) */
  catReaction: CatStateName;
  /** 만지는 상호작용이라 물기·하악질 판정을 거치는지 */
  touches: boolean;
}

// 하루 상한 60 안에서 단계가 오를수록 고를 수 있는 선택지가 늘도록, 한 상호작용으로 상한을 다 채우지 못하게 잡았다.
const DEFS = {
  giveBugeo: {
    id: 'giveBugeo',
    label: '북어 드리기',
    shortLabel: '북어',
    minLevel: 1,
    exclusive: false,
    durationMs: 1_200,
    affinity: 4,
    dailyLimit: 3,
    needsItem: 'bugeo',
    catReaction: 'eat',
    touches: false,
  },
  pat: {
    id: 'pat',
    label: '궁디팡팡',
    shortLabel: '궁디팡팡',
    minLevel: 1,
    exclusive: false,
    durationMs: 3_000,
    affinity: 3,
    dailyLimit: 5,
    needsItem: null,
    catReaction: 'reactPat',
    touches: true,
  },
  giveChuru: {
    id: 'giveChuru',
    label: '츄르 주기',
    shortLabel: '츄르',
    minLevel: 2,
    exclusive: false,
    durationMs: 2_000,
    affinity: 6,
    dailyLimit: 2,
    needsItem: 'churu',
    catReaction: 'eat',
    touches: false,
  },
  petHead: {
    id: 'petHead',
    label: '머리 쓰다듬기',
    shortLabel: '머리',
    minLevel: 2,
    exclusive: false,
    durationMs: 1_600,
    affinity: 3,
    dailyLimit: 4,
    needsItem: null,
    catReaction: 'reactPet',
    touches: true,
  },
  scratchChin: {
    id: 'scratchChin',
    label: '턱 긁기',
    shortLabel: '턱',
    minLevel: 3,
    exclusive: false,
    durationMs: 2_000,
    affinity: 4,
    dailyLimit: 3,
    needsItem: null,
    catReaction: 'reactPet',
    touches: true,
  },
  rubLegs: {
    id: 'rubLegs',
    label: '다리에 비비기',
    shortLabel: '다리',
    minLevel: 4,
    exclusive: false,
    durationMs: 2_200,
    affinity: 4,
    dailyLimit: 3,
    needsItem: null,
    catReaction: 'rub',
    touches: false,
  },
  walk: {
    id: 'walk',
    label: '같이 산책하기',
    shortLabel: '산책',
    minLevel: 4,
    exclusive: true,
    durationMs: 120_000,
    affinity: 10,
    dailyLimit: 1,
    needsItem: null,
    catReaction: 'follow',
    touches: false,
  },
  scratchBack: {
    id: 'scratchBack',
    label: '등 긁어 주기',
    shortLabel: '등',
    minLevel: 5,
    exclusive: false,
    durationMs: 2_000,
    affinity: 5,
    dailyLimit: 3,
    needsItem: null,
    catReaction: 'reactPet',
    touches: true,
  },
  hold: {
    id: 'hold',
    label: '안기',
    shortLabel: '안기',
    stopLabel: '내려놓기',
    minLevel: 5,
    exclusive: true,
    durationMs: 90_000,
    affinity: 10,
    dailyLimit: 1,
    needsItem: null,
    catReaction: 'held',
    touches: false,
  },
  scratchCrown: {
    id: 'scratchCrown',
    label: '정수리 긁기',
    shortLabel: '정수리',
    minLevel: 6,
    exclusive: false,
    durationMs: 4_000,
    affinity: 6,
    dailyLimit: 2,
    needsItem: null,
    catReaction: 'purr',
    touches: true,
  },
  lapSit: {
    id: 'lapSit',
    label: '무릎에 앉히기',
    shortLabel: '무릎',
    minLevel: 6,
    exclusive: false,
    // 앉은 주민이 움직일 때까지(공개 채널은 PUBLIC_SEATED_MAX_MS까지)
    durationMs: Infinity,
    affinity: 8,
    dailyLimit: 1,
    needsItem: null,
    catReaction: 'lapSit',
    touches: false,
  },
  napTogether: {
    id: 'napTogether',
    label: '같이 낮잠 자기',
    shortLabel: '낮잠',
    minLevel: 6,
    exclusive: false,
    // 누운 주민이 움직일 때까지(공개 채널은 PUBLIC_SEATED_MAX_MS까지)
    durationMs: Infinity,
    affinity: 10,
    dailyLimit: 1,
    needsItem: null,
    catReaction: 'bellyNap',
    touches: false,
  },
} satisfies { [K in InteractionId]: InteractionDef & { id: K } };

export const INTERACTIONS: Readonly<Record<InteractionId, InteractionDef>> = DEFS;

/** exclusive: true인 상호작용 id(산책·안기 등 한 사람이 데려가는 것) */
export type ExclusiveInteractionId = {
  [K in InteractionId]: (typeof DEFS)[K]['exclusive'] extends true ? K : never;
}[InteractionId];

export function isExclusiveInteraction(id: InteractionId): id is ExclusiveInteractionId {
  return INTERACTIONS[id].exclusive;
}
