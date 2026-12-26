import {
  aimAtPoint,
  aimLook,
  SIGHT_RANGE_M,
  sightHit,
  type Aim,
  type AimTarget,
  type Point3,
  type Sight,
  type SnowballPath,
  type SnowObstacle,
  type SnowTarget,
} from '@psv/game-core';
import type { MapDef } from '@psv/shared';
import type { SnowMarks, Tint } from './snowMarks';

/** 1인칭에서 보는 눈과 방향(길이 1) */
export interface Look {
  eye: Point3;
  dir: Point3;
}

interface LookScene<T> {
  from: Point3;
  people: readonly T[];
  bodies: readonly SnowTarget[];
  snowmen: readonly SnowTarget[];
}

export interface LookAim {
  /** 조준점이 가리키는 곳에 떨어지는 방향과 올림. clear를 주면 조준점 가까이의 사람 쪽으로 끌어당긴다 */
  solve<T extends AimTarget & SnowTarget>(
    look: Look,
    scene: LookScene<T>,
    held: T | null,
    clear: ((path: SnowballPath, sec: number) => boolean) | null,
  ): Aim<T>;
}

export function createLookAim(map: MapDef, obstacles: readonly SnowObstacle[]): LookAim {
  const sight: Sight = { found: false, at: { x: 0, y: 0, z: 0 }, body: null };
  return {
    solve({ eye, dir }, { from, people, bodies, snowmen }, held, clear) {
      sightHit(map, obstacles, bodies, eye, dir, SIGHT_RANGE_M, sight);
      // 눈사람을 똑바로 겨눈 것은 곁의 사람에게 끌려가지 않는다
      const { body } = sight;
      if (clear && !(body && snowmen.includes(body))) {
        const aim = aimLook(from, eye, dir, people, clear, held);
        if (aim) return aim;
      }
      return { target: null, ...aimAtPoint(from, sight.at) };
    },
  };
}

// 조준점을 눈앞 이만큼(m)에 그린다. 어디에 그려도 화면 가운데다
const CROSS_M = 2;
const CROSS_DOT = 0.028;
const CROSS_RING = 0.1;

/** 화면 가운데의 조준점. 사람을 겨누면(locked) 색이 바뀌고 고리가 둘러진다 */
export function drawCrosshair(
  marks: SnowMarks,
  { eye, dir }: Look,
  tint: Tint,
  alpha: number,
  locked: boolean,
): void {
  const x = eye.x + dir.x * CROSS_M;
  const y = eye.y + dir.y * CROSS_M;
  const z = eye.z + dir.z * CROSS_M;
  marks.facing(x, y, z, CROSS_DOT, 0, tint, alpha);
  if (locked) marks.facing(x, y, z, CROSS_RING, 0.66, tint, alpha);
}
