import type { CloneMapDef } from './clone';
import { buildBlocked } from './grid';
import type { MapProp } from './types';

const SIZE = { widthCells: 40, depthCells: 30, cellSize: 1 };

const props: MapProp[] = [];

export const CLONE_LIVING_MAP: CloneMapDef = {
  id: 'cloneLiving',
  name: '이장님 댁 거실',
  indoor: true,
  ...SIZE,
  blocked: buildBlocked(SIZE, props, []),
  props,
  bowls: [
    { x: 3.5, z: 3.5 },
    { x: 36.5, z: 3.5 },
    { x: 3.5, z: 26.5 },
    { x: 36.5, z: 26.5 },
  ],
  noSpawn: [],
  surfaces: [{ kind: 'plaza', min: { x: 0, z: 0 }, max: { x: 40, z: 30 } }],
};
