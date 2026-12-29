import { CLONE_MAPS, type CloneMapDef } from '@psv/shared';

const WIDTH = 40;
const DEPTH = 30;
const PILLAR = { x0: 24, x1: 28, z0: 12, z1: 18 };

/** 테스트용: 울타리 안에 기둥 하나만 있는 맵. 실제 맵의 가구가 바뀌어도 규칙 테스트가 흔들리지 않게 */
export const TEST_MAP: CloneMapDef = {
  ...CLONE_MAPS.clonePlaza,
  widthCells: WIDTH,
  depthCells: DEPTH,
  cellSize: 1,
  blocked: Array.from({ length: DEPTH }, (_, z) =>
    Array.from({ length: WIDTH }, (_, x) => {
      const edge = x === 0 || z === 0 || x === WIDTH - 1 || z === DEPTH - 1;
      const pillar = x >= PILLAR.x0 && x < PILLAR.x1 && z >= PILLAR.z0 && z < PILLAR.z1;
      return edge || pillar ? '#' : '.';
    }).join(''),
  ),
  bowls: [
    { x: 3.5, z: 3.5, name: '북서' },
    { x: 36.5, z: 3.5, name: '북동' },
    { x: 3.5, z: 26.5, name: '남서' },
    { x: 36.5, z: 26.5, name: '남동' },
  ],
  noSpawn: [{ min: { x: 10, z: 10 }, max: { x: 14, z: 14 } }],
};
