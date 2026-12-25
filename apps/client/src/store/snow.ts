import { create } from 'zustand';
import type { SandboxScene } from '@/render/sandbox/sandboxScene';
import type { SnowStatus } from '@/render/sandbox/snow/snowPlay';

/** 눈 놀이의 저장소. 씬이 바뀔 때만 알려 주는 값과 누름을 잇는다(프레임 값 없음) */
export interface SnowState {
  /** 눈 놀이 맵의 씬이 알려 준 내 상태. 다른 맵이면 null */
  status: SnowStatus | null;
}

export const useSnowStore = create<SnowState>()(() => ({ status: null }));

type SnowScene = Pick<SandboxScene, 'throwSnow'>;
let scene: SnowScene | null = null;

export function setSnow(status: SnowStatus | null): void {
  useSnowStore.setState({ status });
}

/** 씬이 준비되면 버튼·키를 잇는다. 반환값은 해제 */
export function bindSnow(next: SnowScene): () => void {
  scene = next;
  return () => {
    if (scene !== next) return;
    scene = null;
    setSnow(null);
  };
}

export function throwSnow(): void {
  scene?.throwSnow();
}
