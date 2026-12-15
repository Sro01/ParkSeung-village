export interface VillageDecorationDef {
  id: string;
  name: string;
  slot: number;
}

// id는 3D 소품 노드 이름(deco_N)과 1:1이고, N번째 판 완료 시 slot N이 생긴다.
export const VILLAGE_DECORATIONS: readonly VillageDecorationDef[] = [
  { id: 'deco_0', name: '화단', slot: 0 },
  { id: 'deco_1', name: '가로등 점등', slot: 1 },
  { id: 'deco_2', name: '현수막', slot: 2 },
  { id: 'deco_3', name: '깃발', slot: 3 },
  { id: 'deco_4', name: '꽃가루', slot: 4 },
  { id: 'deco_5', name: '전광판 사진 교체', slot: 5 },
  { id: 'deco_6', name: '풍선 다발', slot: 6 },
  { id: 'deco_7', name: '꼬마전구 줄', slot: 7 },
  { id: 'deco_8', name: '북어 조형물', slot: 8 },
  { id: 'deco_9', name: '씅질이 동상', slot: 9 },
];
