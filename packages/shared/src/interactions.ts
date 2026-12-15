import type { InteractionId } from './ids';

export interface InteractionDef {
  id: InteractionId;
  label: string;
  minLevel: number;
  exclusive: boolean;
  durationMs: number;
  affinity: number;
  dailyLimit: number;
  needsItem: 'bugeo' | 'churu' | null;
}

// 하루 상한 60 안에서 단계가 오를수록 고를 수 있는 선택지가 늘도록, 한 상호작용으로 상한을 다 채우지 못하게 잡았다.
const DEFS = {
  giveBugeo: {
    id: 'giveBugeo',
    label: '북어 드리기',
    minLevel: 1,
    exclusive: false,
    durationMs: 1_200,
    affinity: 4,
    dailyLimit: 3,
    needsItem: 'bugeo',
  },
  pat: {
    id: 'pat',
    label: '궁디팡팡',
    minLevel: 1,
    exclusive: false,
    durationMs: 3_000,
    affinity: 3,
    dailyLimit: 5,
    needsItem: null,
  },
  giveChuru: {
    id: 'giveChuru',
    label: '츄르 주기',
    minLevel: 2,
    exclusive: false,
    durationMs: 2_000,
    affinity: 6,
    dailyLimit: 2,
    needsItem: 'churu',
  },
  petHead: {
    id: 'petHead',
    label: '머리 쓰다듬기',
    minLevel: 2,
    exclusive: false,
    durationMs: 1_600,
    affinity: 3,
    dailyLimit: 4,
    needsItem: null,
  },
  scratchChin: {
    id: 'scratchChin',
    label: '턱 긁기',
    minLevel: 3,
    exclusive: false,
    durationMs: 2_000,
    affinity: 4,
    dailyLimit: 3,
    needsItem: null,
  },
  rubLegs: {
    id: 'rubLegs',
    label: '다리에 비비기',
    minLevel: 4,
    exclusive: false,
    durationMs: 2_200,
    affinity: 4,
    dailyLimit: 3,
    needsItem: null,
  },
  walk: {
    id: 'walk',
    label: '같이 산책하기',
    minLevel: 4,
    exclusive: true,
    durationMs: 120_000,
    affinity: 10,
    dailyLimit: 1,
    needsItem: null,
  },
  scratchBack: {
    id: 'scratchBack',
    label: '등 긁어 주기',
    minLevel: 5,
    exclusive: false,
    durationMs: 2_000,
    affinity: 5,
    dailyLimit: 3,
    needsItem: null,
  },
  hold: {
    id: 'hold',
    label: '안기',
    minLevel: 5,
    exclusive: true,
    durationMs: 90_000,
    affinity: 10,
    dailyLimit: 1,
    needsItem: null,
  },
  scratchCrown: {
    id: 'scratchCrown',
    label: '정수리 긁기',
    minLevel: 6,
    exclusive: false,
    durationMs: 4_000,
    affinity: 6,
    dailyLimit: 2,
    needsItem: null,
  },
  lapSit: {
    id: 'lapSit',
    label: '무릎에 앉히기',
    minLevel: 6,
    exclusive: false,
    durationMs: 15_000,
    affinity: 8,
    dailyLimit: 1,
    needsItem: null,
  },
  napTogether: {
    id: 'napTogether',
    label: '같이 낮잠 자기',
    minLevel: 6,
    exclusive: false,
    durationMs: 20_000,
    affinity: 10,
    dailyLimit: 1,
    needsItem: null,
  },
} satisfies { [K in InteractionId]: InteractionDef & { id: K } };

export const INTERACTIONS: Readonly<Record<InteractionId, InteractionDef>> = DEFS;
