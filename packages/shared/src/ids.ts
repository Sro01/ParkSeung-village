export const GENDERS = ['male', 'female'] as const;
export type Gender = (typeof GENDERS)[number];

export const MAP_IDS = ['parkseung', 'dong101'] as const;
export type MapId = (typeof MAP_IDS)[number];

export const ROOM_KINDS = ['public', 'friend'] as const;
export type RoomKind = (typeof ROOM_KINDS)[number];

export const MINIGAME_IDS = ['flee366', 'patChallenge', 'findSeungjil'] as const;
export type MinigameId = (typeof MINIGAME_IDS)[number];

export const CAT_MOODS = ['good', 'normal', 'grumpy'] as const;
export type CatMood = (typeof CAT_MOODS)[number];

export const BODY_PARTS = ['leftArm', 'rightArm', 'leftLeg', 'rightLeg', 'neck'] as const;
export type BodyPart = (typeof BODY_PARTS)[number];

export const INTERACTION_IDS = [
  'giveBugeo',
  'pat',
  'giveChuru',
  'petHead',
  'scratchChin',
  'rubLegs',
  'walk',
  'scratchBack',
  'hold',
  'scratchCrown',
  'lapSit',
  'napTogether',
] as const;
export type InteractionId = (typeof INTERACTION_IDS)[number];
