import type { Object3D } from 'three';

/** 장식 등장 연출 길이(ms) */
export const APPEAR_MS = 1000;
// easeOutBack의 넘침 정도: 1.15배쯤 부풀었다 제자리로
const OVERSHOOT = 2.2;

/** 장식 등장 크기 곡선: 0에서 통통 튀며 커져 1에서 멈춘다 */
export function appearScale(tMs: number): number {
  if (tMs <= 0) return 0;
  if (tMs >= APPEAR_MS) return 1;
  const x = tMs / APPEAR_MS - 1;
  return 1 + (OVERSHOOT + 1) * x * x * x + OVERSHOOT * x * x;
}

/**
 * 방 상태의 장식 목록에서 "새로 생긴 것"만 골라낸다.
 * 처음 받은 목록(입장 때 이미 있던 것)은 새것이 아니라 바로 보인다
 */
export function createDecorationTracker() {
  let known: Set<string> | null = null;
  return {
    update(ids: readonly string[]): string[] {
      if (known === null) {
        known = new Set(ids);
        return [];
      }
      const added = ids.filter((id) => !known?.has(id));
      known = new Set(ids);
      return added;
    },
  };
}

/**
 * 새 장식의 등장 연출. 미니게임 중에 생긴 것은 hold로 숨겨 두었다가 샌드박스로 돌아와 play 한다.
 * 프레임마다 update(dt)를 부른다(연출할 것이 없으면 아무것도 안 한다)
 */
export function createDecorationAppear() {
  const held: Object3D[] = [];
  const active: { obj: Object3D; t: number }[] = [];
  return {
    get busy() {
      return active.length > 0;
    },
    /** 크기 0으로 숨겨 등장을 기다리게 한다 */
    hold(obj: Object3D) {
      obj.scale.setScalar(0);
      if (!held.includes(obj)) held.push(obj);
    },
    /** 기다리던 장식을 모두 등장시킨다 */
    play() {
      for (const obj of held.splice(0)) active.push({ obj, t: 0 });
    },
    update(dtMs: number) {
      for (let i = active.length - 1; i >= 0; i--) {
        const a = active[i];
        if (!a) continue;
        a.t += dtMs;
        a.obj.scale.setScalar(appearScale(a.t));
        if (a.t >= APPEAR_MS) active.splice(i, 1);
      }
    },
  };
}
