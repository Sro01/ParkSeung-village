import { buildBlocked } from './grid';
import type { MapDef } from './types';

// 가장자리 한 칸은 벽. 안쪽 10×8칸(x 1~10, z 1~8)이 방바닥이고 문은 남쪽 벽 가운데(x 5~6)다
const SIZE = { widthCells: 12, depthCells: 10, cellSize: 1 };

/** 문 앞 칸(가구를 못 놓는다): 들어오고 나가는 길을 막지 않게 */
export const MYROOM_DOORWAY: readonly { cx: number; cz: number }[] = [5, 6].flatMap((cx) =>
  [7, 8].map((cz) => ({ cx, cz })),
);

/** 가구를 놓기 전의 빈 방. 배치에 따라 바뀌는 통행 격자는 game-core의 `createHomeMaps`가 만든다 */
export const MYROOM_MAP: MapDef = {
  id: 'myroom',
  ...SIZE,
  blocked: buildBlocked(SIZE, [], []),
  // 가구를 못 놓는 문 앞 칸 안이어야 언제나 비어 있다. 나가기 버튼 거리(1.1)보다는 멀리
  spawn: { x: 6, z: 7.2 },
  minigameEntrances: [],
  catSpots: { middle: { x: 6, z: 4.5 } },
  hideSpots: [],
  decorationSlots: [],
  statue: null,
  props: [],
  portals: [{ to: 'parkseung', at: { x: 6, z: 8.4 }, rotY: Math.PI, radius: 1.1 }],
  houses: [],
  surfaces: [],
};
