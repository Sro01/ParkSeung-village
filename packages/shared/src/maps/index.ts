import type { MapId } from '../ids';
import { DONG101_MAP } from './dong101';
import { PARKSEUNG_MAP } from './parkseung';
import type { MapDef } from './types';

export * from './types';
export { cellOf, groundHeight, isWalkable } from './grid';

export const MAPS: Readonly<Record<MapId, MapDef>> = {
  parkseung: PARKSEUNG_MAP,
  dong101: DONG101_MAP,
};
