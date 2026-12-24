import { z } from 'zod';

export const HOME_STYLE_SLOTS = ['wall', 'floor', 'frame'] as const;
export type HomeStyleSlot = (typeof HOME_STYLE_SLOTS)[number];

export interface HomeStyleDef {
  id: string;
  slot: HomeStyleSlot;
  name: string;
  /** 씅코인 가격. 0은 처음부터 가진 기본 */
  price: number;
}

// 산 것은 가구처럼 진행의 ownedItems에 들어간다
export const HOME_STYLES = [
  { id: 'wall_pink', slot: 'wall', name: '분홍 줄무늬 벽지', price: 0 },
  { id: 'wall_cream', slot: 'wall', name: '크림색 벽지', price: 6 },
  { id: 'wall_mint', slot: 'wall', name: '민트 물방울 벽지', price: 8 },
  { id: 'wall_paw', slot: 'wall', name: '발바닥 벽지', price: 12 },
  { id: 'wall_night', slot: 'wall', name: '밤하늘 벽지', price: 15 },
  { id: 'floor_wood', slot: 'floor', name: '나무 바닥', price: 0 },
  { id: 'floor_dark', slot: 'floor', name: '진한 나무 바닥', price: 6 },
  { id: 'floor_check', slot: 'floor', name: '체크 타일 바닥', price: 10 },
  { id: 'floor_grass', slot: 'floor', name: '잔디 바닥', price: 12 },
  { id: 'frame_none', slot: 'frame', name: '액자 없음', price: 0 },
  { id: 'frame_seungjil', slot: 'frame', name: '씅질이 액자', price: 10 },
] as const satisfies readonly HomeStyleDef[];

export type HomeStyleId = (typeof HOME_STYLES)[number]['id'];

export const homeStyleSchema = z.object({
  wall: z.string().max(32),
  floor: z.string().max(32),
  // 액자를 팔기 전의 저장과 옛 화면이 보낸 것에는 없다
  frame: z.string().max(32).default('frame_none'),
});
export type HomeStyle = z.infer<typeof homeStyleSchema>;

export const DEFAULT_HOME_STYLE: Readonly<HomeStyle> = {
  wall: 'wall_pink',
  floor: 'floor_wood',
  frame: 'frame_none',
};

export function homeStyleDef(id: string): (HomeStyleDef & { id: HomeStyleId }) | undefined {
  return HOME_STYLES.find((s) => s.id === id);
}
