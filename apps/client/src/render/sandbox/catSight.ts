import { Vector3, type Camera } from 'three';
import { createSightLine, type Blocker } from './occlusion';

// 몸의 점이 이만큼은 보여야 보이는 것으로 친다
const SEEN_POINTS = 2;
// 1인칭에서는 곁에 선 씅질이가 발치라 화면 아래로 벗어난다. 이 거리(m) 안에서는 아래로 화면 반 개만큼 봐준다
const AT_FEET_M = 1.7;
const AT_FEET_BOTTOM = -2;

export interface CatSight {
  /** 카메라에 씅질이가 보이는지. body = 몸 곳곳(CatView.bodyPoints), solids = 불투명한 것들. 카메라를 놓은 뒤에 부른다 */
  sees(body: readonly Vector3[], solids: readonly Blocker[]): boolean;
}

export function createCatSight(camera: Camera): CatSight {
  const line = createSightLine();
  const at = new Vector3();
  const onScreen = (p: Vector3) => {
    const eye = camera.position;
    const bottom = Math.hypot(p.x - eye.x, p.z - eye.z) <= AT_FEET_M ? AT_FEET_BOTTOM : -1;
    at.copy(p).project(camera);
    return Math.abs(at.x) <= 1 && at.y <= 1 && at.y >= bottom && Math.abs(at.z) <= 1;
  };
  return {
    sees(body, solids) {
      camera.updateMatrixWorld();
      let seen = 0;
      for (const p of body)
        if (onScreen(p) && !line.blocked(camera.position, p, solids) && ++seen >= SEEN_POINTS)
          return true;
      return false;
    },
  };
}
