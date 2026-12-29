import type { CloneMapId } from '../ids';
import { CLONE_LIVING_MAP } from './cloneLiving';
import { CLONE_PLAZA_MAP } from './clonePlaza';
import type { Rect } from './grid';
import type { MapScenery, Vec2 } from './types';

/** 북어 그릇 하나의 가운데 자리 */
export interface CloneBowl extends Vec2 {
  /** 알림에 "○○ 쪽 그릇"으로 쓰는 이름. 그릇에서 가까운, 그 맵에 하나뿐인 표지 */
  name: string;
}

/**
 * "분신 씅질이" 전용 맵. 좌표는 마을 맵과 같이 북서쪽 모서리가 원점이다.
 * 상태에 싣는 좌표가 0~128m라 격자가 그 안에 들어야 한다
 */
export interface CloneMapDef extends MapScenery {
  id: CloneMapId;
  /** 대기실에 보이는 이름 */
  name: string;
  /** 실내면 하늘과 바깥 땅 대신 벽으로 둘러싼다 */
  indoor: boolean;
  /** 북어 그릇. 씅질이가 설 수 있는 자리이고 그릇은 길을 막지 않는다. 인덱스 = 그릇 번호 */
  bowls: readonly [CloneBowl, CloneBowl, CloneBowl, CloneBowl];
  /** 지나다닐 수는 있지만 시작 자리로는 쓰지 않는 곳(탁자 밑 등) */
  noSpawn: readonly Rect[];
}

export const CLONE_MAPS: Readonly<Record<CloneMapId, CloneMapDef>> = {
  clonePlaza: CLONE_PLAZA_MAP,
  cloneLiving: CLONE_LIVING_MAP,
};
