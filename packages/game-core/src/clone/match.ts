import type { CloneCatView, CloneInput, CloneMapDef, CloneResultWay } from '@psv/shared';

/** 판에 나온 사람 한 명 */
export interface ClonePlayer {
  /** 부르는 쪽이 정한 이름(서버의 세션 id) */
  readonly key: string;
  /** 이 사람의 씅질이 id */
  readonly cat: string;
  /** 먹은 그릇 번호 */
  readonly eaten: readonly number[];
  readonly out: boolean;
}

export type CloneMatchEvent =
  /** 탈락: 맞았거나 나갔다. 둘은 똑같이 보인다 */
  | { type: 'out'; key: string }
  /** 새 그릇을 다 먹었다(본인에게만 알린다. 이미 먹은 그릇이면 일어나지 않는다) */
  | { type: 'ate'; key: string }
  /** 모두에게 "누군가 북어를 챙겼다!"를 지금 띄운다. 늦추는 시간은 규칙이 이미 셌다 */
  | { type: 'bugeo' }
  /** 판이 끝났다. empty = 남은 사람이 한꺼번에 모두 나가 기록 없이 끝남 */
  | { type: 'end'; winner: string | null; way: CloneResultWay | 'empty' };

export interface CloneMatchOptions {
  map: CloneMapDef;
  /** 사람들의 key. 서로 다르다 */
  players: readonly string[];
  /**
   * 자리·순서·씅질이 id·분신의 행동이 모두 여기서 나온다.
   * `createRng`는 씨앗이 32비트라 밖에 보이는 값으로 되짚을 수 있으므로 서버는 암호학적 난수를 넣는다(시드 난수는 테스트용)
   */
  random: () => number;
}

/** 한 판. 시계를 보지 않고 `step` 한 번에 `CLONE_TUNING.tickMs`만큼 흐른다 */
export interface CloneMatch {
  /** 마지막으로 계산한 틱. 시작을 세는 동안은 음수, 0부터 움직인다 */
  readonly tick: number;
  /**
   * 화면에 있는 씅질이 전부. 사람과 분신이 섞여 있고 순서도 무작위다.
   * 공개 상태는 이 순서 그대로, `CloneCatView`의 칸만 옮긴다. 다 꺼진 씅질이는 빠진다
   */
  readonly cats: readonly Readonly<CloneCatView>[];
  /** 나온 사람 모두(탈락한 사람 포함) */
  readonly players: readonly ClonePlayer[];
  /**
   * 다음 `step`부터 쓸 입력. 방향·달리기는 새 입력이 올 때까지 이어진다.
   * act는 다음 `step` 한 번에만 넘기고, 먹혔든 아니든 지운다. 시작을 세는 동안의 act는 버린다.
   * 한 틱에 여럿이 오면 punch가 먼저고, 없으면 마지막 것이다(null은 앞의 act를 지우지 않는다).
   * 같은 틱의 냥펀치끼리는 들어온 순서대로 판정한다
   */
  input(key: string, input: CloneInput): void;
  /** 스스로 나갔거나 재접속 유예가 끝났다. 탈락은 다음 `step`의 out 이벤트로 나온다 */
  leave(key: string): void;
  /** 한 틱 진행하고 그동안 일어난 일을 순서대로 돌려준다. end 뒤에는 꺼지는 중인 씅질이의 시간만 흐른다 */
  step(): readonly CloneMatchEvent[];
}

export function createCloneMatch(_options: CloneMatchOptions): CloneMatch {
  throw new Error('판의 규칙은 2단계 A가 채운다');
}
