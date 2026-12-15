import type { MapId, RoomKind } from '@psv/shared';
import { create } from 'zustand';
import { useProgressStore } from './progress';

/** 화면 값. 새 화면을 만드는 담당이 여기에 값을 더하고 App.tsx의 분기에 화면을 꽂는다 */
export type Screen = 'onboarding' | 'lobby';

export interface RoomInfo {
  kind: RoomKind;
  mapId: MapId;
  villageCode: string | null;
}

interface SessionState {
  screen: Screen;
  room: RoomInfo | null;
  settingsOpen: boolean;
  goTo(screen: Screen): void;
  setRoom(room: RoomInfo | null): void;
  setSettingsOpen(open: boolean): void;
}

export const useSessionStore = create<SessionState>()((set) => ({
  screen: useProgressStore.getState().progress ? 'lobby' : 'onboarding',
  room: null,
  settingsOpen: false,
  goTo: (screen) => set({ screen }),
  setRoom: (room) => set({ room }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
}));
