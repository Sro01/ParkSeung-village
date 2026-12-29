import { CLONE_TUNING, type CloneCatView, type CloneInput, type CloneMapDef } from '@psv/shared';
import type { Vec2 } from '@psv/shared';
import { stepPlayer, turnToward, wrapAngle } from '../walk';

const { tickMs, move, punch, bugeo } = CLONE_TUNING;
const NOTCH = (Math.PI * 2) / move.directions;
const TURN = 1 - Math.exp(-tickMs / move.turnTauMs);

/** 시간(ms)을 틱 수로 */
export const cloneTicks = (ms: number): number => Math.round(ms / tickMs);

/** 아무것도 누르지 않은 입력. 연결이 끊긴 사람에게도 이것을 넣는다 */
export const CLONE_STILL: CloneInput = { x: 0, z: 0, run: false, act: null };

/** 씅질이 한 마리의 움직임. id를 뺀 앞의 네 칸만 공개 상태로 나간다 */
export interface CloneMotion extends Omit<CloneCatView, 'id'> {
  /** 끝이 정해진 동작(punch·stun·eat·hiss·fade·reveal)이 끝나기까지 남은 틱 */
  left: number;
  /** 다시 냥펀치를 할 수 있기까지 남은 틱 */
  punchWait: number;
  /** 지금 휘두르는 냥펀치가 분신을 맞혔다. 다 휘두르고 나면 굳는다 */
  willStun: boolean;
  /** 먹은 북어 수. 달리는 속도에만 쓰인다 */
  eaten: number;
  /** 걷고 있는 방향의 눈금 번호. 걷지 않으면 null */
  dir: number | null;
}

export function createCloneMotion(at: Vec2, ry: number): CloneMotion {
  return {
    x: at.x,
    z: at.z,
    ry,
    action: 'idle',
    left: 0,
    punchWait: 0,
    willStun: false,
    eaten: 0,
    dir: null,
  };
}

/** 눈금 번호의 각(라디안) */
export const cloneAngle = (dir: number): number => dir * NOTCH;

/**
 * 민 방향을 실제로 걷는 방향의 눈금으로. 공개되는 자취로 손버릇이 드러나지 않게 고운 모양을 버린다:
 * 한 눈금이 안 되는 떨림은 따르지 않고, 크게 꺾을 때는 누구나 같은 빠르기로 돈다
 */
export function cloneTurn(from: number | null, want: number): number {
  if (from === null) return Math.round(want / NOTCH);
  const off = wrapAngle(want - from * NOTCH) / NOTCH;
  // 꼭 한 눈금 차이가 계산 오차로 묻히지 않게
  if (Math.abs(off) < 1 - 1e-6) return from;
  return from + Math.sign(off) * Math.min(move.turnSteps, Math.round(Math.abs(off)));
}

/** 먹을 수 있는 거리 안의 그릇 번호. 없으면 null(그릇끼리는 멀리 떨어져 있다) */
export function cloneBowlNear(map: Pick<CloneMapDef, 'bowls'>, at: Vec2): number | null {
  const i = map.bowls.findIndex((b) => Math.hypot(b.x - at.x, b.z - at.z) <= bugeo.reach);
  return i < 0 ? null : i;
}

/**
 * 한 마리를 한 틱 움직인다(motion을 고친다). 서버의 사람·분신과 클라이언트의 예측이 모두 이 함수만 쓴다.
 * 돌려주는 값: punch = 이번 틱에 냥펀치를 휘둘렀다(맞았는지는 규칙이 판정), ate = 그릇 하나를 끝까지 먹었다.
 * hiss·fade·reveal은 규칙이 action과 left를 넣어 시작하고, 여기서는 시간만 센다.
 * stun은 규칙이 willStun만 켜면 휘두르기가 끝난 틱에 여기서 시작한다
 */
export function stepCloneMotion(
  map: CloneMapDef,
  motion: CloneMotion,
  input: CloneInput,
): 'punch' | 'ate' | null {
  const m = motion;
  const dirBefore = m.dir;
  m.dir = null;
  if (m.punchWait > 0) m.punchWait--;
  switch (m.action) {
    case 'hiss':
    case 'fade':
    case 'reveal':
      if (m.left > 0) m.left--;
      return null;
    case 'punch':
    case 'stun':
      if (--m.left > 0) return null;
      if (m.willStun) {
        m.willStun = false;
        m.action = 'stun';
        m.left = cloneTicks(punch.stunMs);
        return null;
      }
      m.action = 'idle';
  }

  if (input.act === 'punch' && m.punchWait === 0) {
    m.action = 'punch';
    m.left = cloneTicks(punch.swingMs);
    m.punchWait = cloneTicks(punch.cooldownMs);
    return 'punch';
  }

  if (Math.hypot(input.x, input.z) > 0) {
    const runSpeed = input.run ? move.runSpeeds[m.eaten] : undefined;
    // 조이스틱을 민 세기는 버린다. 세기에 따라 빠르기가 다르면 사람만 티가 난다
    m.dir = cloneTurn(dirBefore, Math.atan2(input.x, input.z));
    const angle = cloneAngle(m.dir);
    const dir = { x: Math.sin(angle), z: Math.cos(angle) };
    stepPlayer(map, m, dir, runSpeed ?? move.walkSpeed, tickMs, m);
    m.ry = turnToward(m.ry, angle, TURN);
    m.action = runSpeed === undefined ? 'walk' : 'run';
    return null;
  }

  if (input.act === 'groom' || input.act === 'loaf') {
    m.action = m.action === input.act ? 'idle' : input.act;
    return null;
  }
  const bowl = map.bowls[cloneBowlNear(map, m) ?? -1];
  if (input.act === 'eat' && bowl && m.action !== 'eat') {
    m.action = 'eat';
    m.left = cloneTicks(bugeo.eatMs);
    return null;
  }
  if (m.action === 'eat' && bowl) {
    if (bowl.x !== m.x || bowl.z !== m.z)
      m.ry = turnToward(m.ry, Math.atan2(bowl.x - m.x, bowl.z - m.z), TURN);
    if (--m.left > 0) return null;
    m.action = 'idle';
    return 'ate';
  }
  if (m.action === 'walk' || m.action === 'run') m.action = 'idle';
  return null;
}
