import type { MapId } from '../ids';
import { DONG101_MAP } from './dong101';
import { MYROOM_MAP } from './myroom';
import { PARKSEUNG_MAP } from './parkseung';
import type { MapDef } from './types';
import { XMAS_MAP } from './xmas';

export * from './types';
export * from './clone';
export { cellOf, groundHeight, isWalkable, surfaceAt } from './grid';
export { MYROOM_DOORWAY } from './myroom';

export const MAPS: Readonly<Record<MapId, MapDef>> = {
  parkseung: PARKSEUNG_MAP,
  dong101: DONG101_MAP,
  myroom: MYROOM_MAP,
  xmas: XMAS_MAP,
};
