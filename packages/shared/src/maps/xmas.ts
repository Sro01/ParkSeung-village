import { borderFences, buildBlocked } from './grid';
import type { MapDef } from './types';

const SIZE = { widthCells: 60, depthCells: 48, cellSize: 1 };
const props = borderFences(SIZE);

/** 크리스마스 마을(이벤트 맵) */
export const XMAS_MAP: MapDef = {
  id: 'xmas',
  ...SIZE,
  blocked: buildBlocked(SIZE, props, []),
  heightAt: 'flat',
  spawn: { x: 30, z: 40 },
  minigameEntrances: [],
  catSpots: { plaza: { x: 30, z: 30 }, east: { x: 45, z: 24 }, west: { x: 15, z: 24 } },
  hideSpots: [],
  decorationSlots: [],
  statue: null,
  props,
  portals: [{ to: 'parkseung', at: { x: 30, z: 45 } }],
  houses: [],
  snow: { warm: [{ at: { x: 20, z: 34 }, radius: 4 }] },
  treats: { fire: { x: 20, z: 34 }, cocoa: { x: 14, z: 34 } },
  surfaces: [{ kind: 'snow', min: { x: 0, z: 0 }, max: { x: 60, z: 48 } }],
};
