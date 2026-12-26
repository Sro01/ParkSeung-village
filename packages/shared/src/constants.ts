export const CHANNEL_CAPACITY = 20;
export const FRIEND_CAPACITY = 20;
/** 마이룸 하나에 함께 들어갈 수 있는 사람 수(주인 포함) */
export const HOME_CAPACITY = 8;
export const VILLAGE_REVEAL_PLAYS = 10;
export const EXCLUSIVE_MAX_MS = 150_000;
export const EXCLUSIVE_COOLDOWN_MS = 20_000;
/** 공개 채널에서 한 주민이 무릎 앉히기·같이 낮잠으로 씅질이를 차지하는 최대 시간. 친구 마을은 제한이 없다 */
export const PUBLIC_SEATED_MAX_MS = 180_000;
export const CHASE_SPEED_FACTOR = 0.6;
/** 주민 기본 걷기 속도(m/s). 추격 중엔 × CHASE_SPEED_FACTOR */
export const PLAYER_WALK_SPEED = 6;
/** 달리는 속도(m/s) */
export const PLAYER_RUN_SPEED = 8.7;
/** 빙판에서 걸어서 낼 수 있는 가장 빠른 속도의 배율 */
export const ICE_SPEED_FACTOR = 1.28;
/** 빙판에서 달려서 낼 수 있는 가장 빠른 속도(m/s). 배율을 곱하면 11m/s가 넘어 다루기 어렵다 */
export const ICE_RUN_SPEED = 9.3;
export const CHASE_GIVEUP_MS = 60_000;
export const CHASE_GIVEUP_PENALTY = 5;
export const APPEASE_PAT_TAPS = 10;
export const APPEASE_PAT_WINDOW_MS = 3_000;
export const PAT_CHALLENGE_MS = 10_000;
export const PAT_MAX_TAPS_PER_SEC = 20;
export const DAILY_AFFINITY_CAP = 60;
export const DAILY_GREETING_AFFINITY = 5;
export const FIND_SUCCESS_AFFINITY = 10;
export const RECONNECT_GRACE_SEC = 20;
export const TIME_ZONE = 'Asia/Seoul';
export const FLEE_DAYS_PER_SEC = 6;
/** 씅질이 석상에서 사람마다 하루(서울 날짜)에 받는 씅코인 */
export const STATUE_DAILY_COIN = 5;
/** 석상 가운데에서 이 거리 안이면 씅코인을 받을 수 있다 */
export const STATUE_RADIUS = 2.5;
/** 미니게임 입구 아치 가운데에서 이 거리 안이면 행동 버튼이 "○○ 시작"이 된다 */
export const ENTRANCE_RADIUS = 2.5;
/** 포털 바닥 표시 가운데에서 이 거리 안이면 행동 버튼이 "○○로"가 된다 */
export const PORTAL_RADIUS = 2.5;
/** 씅질이와 상호작용할 수 있는 거리(m). 서버는 위치 동기화 지연만큼 INTERACT_RANGE_SLACK을 더해 본다 */
export const INTERACT_RANGE = 3;
export const INTERACT_RANGE_SLACK = 0.5;
/** "오늘 처음 씅질이 곁" 첫 인사 거리(m) */
export const GREETING_RANGE = 3;
/** 친구 마을 자유 채팅 최소 간격. 서버는 이보다 잦은 글을 버린다 */
export const CHAT_INTERVAL_MS = 1_500;
