export const GENDERS = ['male', 'female'] as const;
export type Gender = (typeof GENDERS)[number];

export const MAP_IDS = ['parkseung', 'dong101', 'myroom', 'xmas'] as const;
export type MapId = (typeof MAP_IDS)[number];

export const ROOM_KINDS = ['public', 'friend'] as const;
export type RoomKind = (typeof ROOM_KINDS)[number];

export const MINIGAME_IDS = ['flee366', 'patChallenge', 'findSeungjil'] as const;
export type MinigameId = (typeof MINIGAME_IDS)[number];

/** 멀티 미니게임 "분신 씅질이". 싱글 실행기·점수 접수(`MINIGAME_IDS`)와는 따로 둔다 */
export const CLONE_GAME_ID = 'cloneSeungjil';
/** 랭킹이 있는 게임 전부 */
export const RANKED_GAME_IDS = [...MINIGAME_IDS, CLONE_GAME_ID] as const;
export type RankedGameId = (typeof RANKED_GAME_IDS)[number];

/** "분신 씅질이" 전용 맵. 마을 방으로 들어갈 수 없게 `MAP_IDS`와 따로 둔다 */
export const CLONE_MAP_IDS = ['clonePlaza', 'cloneLiving'] as const;
export type CloneMapId = (typeof CLONE_MAP_IDS)[number];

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

/** 씅질이 상태 이름(서버 CatState.state로 동기화). 순서 = 상태 번호라 새 이름은 끝에 붙인다 */
export const CAT_STATE_NAMES = [
  'idle',
  'wander',
  'goHome',
  'nap',
  'groom',
  'loaf',
  'approach',
  'demand',
  'eat',
  'reactPat',
  'chase',
  'follow',
  'held',
  'lapSit',
  'hiss',
  'bite',
  'reactPet',
  'purr',
  'rub',
  'lickNose',
  'bellyUp',
  'bellyNap',
  'scratch',
] as const;
export type CatStateName = (typeof CAT_STATE_NAMES)[number];
