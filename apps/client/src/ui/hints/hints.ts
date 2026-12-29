import {
  CHASE_GIVEUP_MS,
  EVENT_MAP,
  HOUSE_PRICE,
  MAPS,
  STATUE_DAILY_COIN,
  type MapId,
  type RoomKind,
} from '@psv/shared';
import type { SceneStatus } from '@/store/catFlow';

export interface HintContext {
  kind: RoomKind;
  map: MapId | null;
  status: SceneStatus;
  /** 마이룸 안이면 내 집인지, 밖이면 null */
  home: boolean | null;
  /** 앉기·눕기 버튼이 물건 위에 떠 있다 */
  sittable: boolean;
}

export interface Hint {
  /** 기기에 "봤다"로 남는 값이라 바꾸면 다시 뜬다 */
  id: string;
  text: string;
  /** 지금이 그 순간인지 */
  when(ctx: HintContext): boolean;
  /** 떠 있는 다른 안내를 밀어내고 먼저 뜬다 */
  urgent?: boolean;
  /** 이벤트가 끝나면 도움말에서도 뺀다 */
  event?: boolean;
}

const snowy = ({ map }: HintContext) => map !== null && MAPS[map].snow !== undefined;

/** 처음 겪는 순간 안내. 말풍선과 설정의 도움말이 이 목록을 그대로 쓰고, 순간이 겹치면 앞의 것부터 뜬다 */
export const HINTS: readonly Hint[] = [
  {
    id: 'firstEnter',
    text: '이장님 씅질이를 찾아가 보세요. 가까이 가면 오른쪽 아래에 고양이 버튼이 떠요. 조이스틱을 점선까지 밀면 달려요',
    when: ({ home }) => home === null,
  },
  {
    id: 'nearCat',
    text: '씅질이와 놀아 주면 친밀도가 쌓이고, 단계가 오르면 할 수 있는 게 늘어나요',
    // 집에서는 친밀도가 오르지 않는다
    when: ({ status, home }) => home === null && status.nearCat && !status.chased,
  },
  {
    id: 'firstChase',
    text: `이장님이 쫓아와요! 북어를 드리고 궁디팡팡 하거나, 다른 주민이 대신 북어를 드리거나, ${CHASE_GIVEUP_MS / 1000}초 버티면 풀려요`,
    when: ({ status }) => status.chased,
    urgent: true,
  },
  {
    id: 'snowFight',
    text: '오른쪽 아래 눈송이 버튼을 톡 누르면 발밑에 고리가 뜬 주민에게 눈덩이가 날아가요. 여러 번 맞으면 잠깐 꽁꽁 얼어요',
    when: snowy,
    event: true,
  },
  {
    id: 'snowAim',
    text: '눈송이 버튼을 누른 채 끌면 직접 겨눌 수 있어요',
    when: snowy,
    event: true,
  },
  {
    id: 'snowman',
    text: '점선 동그라미를 누르고 걸으면 눈덩이가 커져요. 노란 버튼으로 내려놔요. 작으면 사라지고, 다른 눈덩이 곁이면 눈사람이 돼요',
    when: snowy,
    event: true,
  },
  {
    id: 'statue',
    text: `광장의 이장님 석상 위에 뜨는 선물 버튼을 누르면 매일 씅코인 ${STATUE_DAILY_COIN}개를 받아요`,
    when: ({ status }) => status.statue,
  },
  {
    id: 'minigameGate',
    text: '미니게임에서 좋은 기록을 내면 씅코인을 받아요. 친구 마을이 있으면 한 판마다 장식도 생겨요',
    when: ({ status }) => status.entrance !== null && !status.chased,
  },
  {
    id: 'cloneGate',
    text: '분신 씅질이는 친구와 함께하는 게임이에요. 둘 이상이 이 아치로 들어와 모두 준비하면 시작해요',
    when: ({ status }) => status.cloneGate && !status.chased,
  },
  {
    id: 'friendVillage',
    text: '왼쪽 위 ‘우리 마을’ 칩을 누르면 마을이 얼마나 꾸며졌는지 볼 수 있어요',
    // 이벤트 맵에는 그 칩도 집도 없다
    when: ({ kind, map, home }) => kind === 'friend' && home === null && map !== EVENT_MAP,
  },
  {
    id: 'houseDoor',
    text: `빈집 문 앞에 가면 씅코인 ${HOUSE_PRICE}개로 내 집을 살 수 있어요. 문패가 걸린 집은 이웃집이라 놀러 갈 수 있어요`,
    // 빈집에는 표시가 없어 문 앞에 가 보기 전에 알린다
    when: ({ kind, map, home }) => kind === 'friend' && home === null && map !== EVENT_MAP,
  },
  {
    id: 'homeEnter',
    text: '마이룸에서는 같은 마을 이웃과 함께 놀 수 있어요. 문이나 메뉴의 ‘박승마을로 나가기’로 돌아가요',
    when: ({ home }) => home !== null,
  },
  {
    id: 'homeEdit',
    text: '오른쪽 위 ‘꾸미기’를 누르면 가구를 놓고 옮길 수 있어요. 가구는 ‘가구점’에서 사요',
    when: ({ home }) => home === true,
  },
  {
    id: 'seated',
    text: '움직이거나 점프하면 일어나요',
    when: ({ status }) => status.seated,
    urgent: true,
  },
  {
    id: 'homeSeat',
    text: '의자나 침대 위에 뜨는 버튼을 누르면 앉거나 누울 수 있어요',
    when: ({ home, sittable }) => home !== null && sittable,
  },
];
