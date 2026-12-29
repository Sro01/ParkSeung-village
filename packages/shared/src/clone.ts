import { z } from 'zod';
import { codeInputSchema } from './api';
import { CLONE_MAP_IDS, type CloneMapId, type Gender } from './ids';
import { joinOptionsSchema } from './messages';
import type { Outfit } from './wardrobe';

// 멀티 미니게임 "분신 씅질이"의 통신 규격.
// 공개 상태(CloneRoomInfo·CloneMemberView·CloneCatView)는 개발자 도구로 누구나 읽는다.
// 어느 씅질이가 누구인지 짐작할 수 있는 것은 여기에 넣지 말고 본인에게만 메시지로 보낸다.

/** Colyseus 방 이름. 친구 마을 코드마다 하나다 */
export const CLONE_ROOM = 'clone';

/** `joinOrCreate(CLONE_ROOM, options)`의 옵션. 거절 사유는 마을과 같은 `ROOM_JOIN_ERRORS`를 쓴다 */
export const cloneJoinOptionsSchema = joinOptionsSchema
  .pick({ playerId: true, nickname: true, gender: true, outfit: true })
  .extend({ code: codeInputSchema });
export type CloneJoinOptions = z.infer<typeof cloneJoinOptionsSchema>;

/**
 * lobby = 대기실, playing = 판 진행(시작 전 세기 포함), result = 판이 끝나고 아무도 대기실로 돌아가지 않았다.
 * 남은 사람이 한꺼번에 모두 나가 기록 없이 끝나면 result 없이 바로 lobby다
 */
export type ClonePhase = 'lobby' | 'playing' | 'result';

/**
 * 씅질이가 하고 있는 것. 사람과 분신이 같은 이름을 쓴다.
 * hiss = 맞은 분신이 하악질하며 꺼짐, fade = 분신이 저절로 꺼짐, reveal = 탈락한 사람의 홀로그램이 꺼지고 주민이 보임.
 * 이 셋은 끝나면 목록에서 빠진다
 */
export const CLONE_ACTIONS = [
  'idle',
  'walk',
  'run',
  'groom',
  'loaf',
  'eat',
  'punch',
  'stun',
  'hiss',
  'fade',
  'reveal',
] as const;
export type CloneAction = (typeof CLONE_ACTIONS)[number];

/** 버튼으로 시키는 동작. groom·loaf는 움직이거나 같은 것을 다시 누를 때까지 이어진다 */
export const CLONE_ACTS = ['punch', 'groom', 'loaf', 'eat'] as const;
export type CloneAct = (typeof CLONE_ACTS)[number];

const axis = z.number().min(-1).max(1);
const noBody = z.object({}).nullish();

/** 클라→서버 메시지. 모양이 틀린 메시지는 서버가 조용히 버린다 */
export const cloneMessageSchemas = {
  /**
   * 지금 누르고 있는 것. 다음 input이 올 때까지 서버가 틱마다 이대로 움직인다. 바뀌었을 때 틱마다 한 번까지만 보내고,
   * 방향이 0이 아닌 동안은 바뀌지 않아도 `move.inputRepeatMs`마다 act 없이 다시 보낸다(시작을 세는 동안에도).
   * 서버는 방향을 밀던 사람에게서 `move.inputExpireMs` 동안 아무것도 안 오면 멈춘 것으로 본다.
   * x·z는 월드 방향이고 세기는 버린다(0,0 = 멈춤).
   * act는 한 번 눌린 동작이다. 받은 뒤 다음 틱 한 번에만 쓰고, 먹혔든 아니든 지운다. 시작을 세는 동안의 act는 버린다.
   * 한 틱 안에 여럿이 오면 punch가 먼저고, 없으면 마지막 것이다. 나중에 온 null은 앞의 act를 지우지 않는다.
   * 서버는 연결이 끊기면 멈춘 것으로 보므로, 다시 붙으면 누르고 있는 것을 바뀌지 않았어도 한 번 보낸다.
   * seq는 보낼 때마다 1씩 는다. 서버는 `ack`로 돌려줄 뿐 크기를 따지지 않는다(새로고침하면 0부터 다시 센다)
   */
  input: z.object({
    seq: z.number().int().min(0).max(0xffff_ffff),
    x: axis,
    z: axis,
    run: z.boolean(),
    act: z.enum(CLONE_ACTS).nullable(),
  }),
  /**
   * 대기실·결과에서만. 준비한 순서로 maxPlayers명까지 받고, 모두(더 많으면 maxPlayers명)가 준비하는 순간 시작한다.
   * 나머지는 role이 waiting인 채로 구경한다
   */
  ready: z.object({ on: z.boolean() }),
  /** 다음 판의 맵. 누구나 바꾸고 마지막에 고른 것을 쓴다. null = 무작위 */
  pickMap: z.object({ map: z.enum(CLONE_MAP_IDS).nullable() }),
  /** 결과 화면의 "한 판 더": 대기실로 */
  again: noBody,
} as const;
/** 클라이언트가 보내는 모양 */
export type CloneClientMessages = {
  [K in keyof typeof cloneMessageSchemas]: z.input<(typeof cloneMessageSchemas)[K]>;
};

/** 씅질이 한 마리에게 한 틱 동안 시키는 것. 사람의 입력과 분신(AI)의 판단이 같은 모양이다 */
export type CloneInput = Omit<CloneClientMessages['input'], 'seq'>;

/** 공개 상태의 씅질이 한 마리. 사람과 분신은 칸이 똑같다. 칸을 더하면 정체가 새는지부터 본다 */
export interface CloneCatView {
  /** 판마다 새로 뽑는 무작위 id */
  id: string;
  x: number;
  z: number;
  ry: number;
  action: CloneAction;
}

/**
 * waiting = 이번 판에 없다(대기실이거나 구경 중), playing = 판에 남아 있다, out = 탈락해 정체가 드러났다.
 * 남은 사람 수 = playing의 수
 */
export type CloneMemberRole = 'waiting' | 'playing' | 'out';

/**
 * 공개 상태의 명단 한 줄. 판 중에 연결이 끊겨도 아무 칸도 바뀌지 않는다
 * (같은 때 멈춘 씅질이가 그 사람이라는 것이 드러난다). 끊긴 것을 보이는 칸도 두지 않는다
 */
export interface CloneMemberView {
  /** 방 안 공개 id(세션 id). 씅질이 id와는 상관없다 */
  id: string;
  nickname: string;
  /** 지금까지 이긴 횟수. 판이 끝난 뒤에만 바뀐다 */
  wins: number;
  ready: boolean;
  role: CloneMemberRole;
}

/** 공개 상태에서 값이 하나인 칸. 여기에 `cats`와 `members`(키 = id)가 더해진다 */
export interface CloneRoomInfo {
  phase: ClonePhase;
  /** 이번(또는 방금 끝난) 판의 id. 첫 판 전에는 '' */
  matchId: string;
  /** 이번(또는 방금 끝난) 판의 맵. 첫 판 전에는 '' */
  map: CloneMapId | '';
  /** 다음 판에 고른 맵. '' = 무작위 */
  pick: CloneMapId | '';
  /** 판의 몇 번째 틱인지. 음수면 시작을 세는 중이고 0에 움직이기 시작한다 */
  tick: number;
}

/** last = 마지막까지 남음, bugeo = 네 그릇을 다 먹음, timeout = 시간이 다 돼 북어 수로 이김, draw = 북어 수도 같아 무승부 */
export type CloneResultWay = 'last' | 'bugeo' | 'timeout' | 'draw';

/**
 * 서버→클라 메시지. 공개 상태와 순서가 뒤집히지 않게 모두 `afterNextPatch`로 보낸다.
 * self·ack·identities·result는 그때그때의 전체 값이라, 다시 붙은 사람에게 그대로 또 보내면 된다
 */
export interface CloneServerMessages {
  /** 본인에게만: 내 씅질이. 판이 시작할 때와 eaten·out이 바뀔 때. 구경꾼에게는 보내지 않는다 */
  self: {
    matchId: string;
    cat: string;
    /** 이번 판에 먹은 그릇 번호(`CloneMapDef.bowls`의 인덱스) */
    eaten: readonly number[];
    out: boolean;
  };
  /**
   * 본인에게만: seq까지의 입력이 tick번째 틱에 처음 쓰였다. 그 뒤 새 ack가 없으면 같은 입력이 이어진 것이다.
   * 클라이언트는 이것과 공개 상태의 tick으로 자기 예측을 맞춘다
   */
  ack: { seq: number; tick: number };
  /** 이번 판에서 탈락한 사람에게만: 아직 남은 사람들의 씅질이. 탈락자가 늘 때마다 다시 보낸다 */
  identities: {
    matchId: string;
    players: readonly { member: string; nickname: string; cat: string }[];
  };
  /** 모두에게: 탈락한 씅질이 안의 주민. 그 씅질이의 action이 reveal로 바뀐 틱에 온다. 꺼지는 동안 (다시) 들어온 사람에게도 준다 */
  reveal: { cat: string; member: string; nickname: string; gender: Gender; outfit: Outfit };
  /**
   * 모두에게: 누군가 이 그릇(`CloneMapDef.bowls`의 인덱스)의 북어를 챙겼다. 다 먹은 때보다 늦게 온다.
   * 누구인지 짐작할 수 있는 것은 더 싣지 않는다
   */
  bugeo: { bowl: number };
  /**
   * 모두에게, 그리고 result 단계에 새로 들어온 사람에게도: 판이 끝났다.
   * 결과를 못 본 승자는 대기실이 된 뒤에 들어와도 다음 판 전까지 받는다. 다시 온 것을 두 번 셈하지 않게 코인은 matchId로 한 번만 준다
   */
  result: {
    matchId: string;
    way: CloneResultWay;
    /** 이긴 사람의 `CloneMemberView.id`. 무승부면 null */
    winner: string | null;
    /** 받는 사람이 얻는 씅코인. 이긴 사람이면 새로 들어왔어도 받고, 아니면 0 */
    coin: number;
    /** 이번 판에 나온 사람 모두(중간에 나간 사람 포함). wins는 이번 승리까지 더한 값 */
    players: readonly { member: string; nickname: string; cat: string; wins: number }[];
  };
}
