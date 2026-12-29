import { coinReward, isPlausibleScore } from '@psv/game-core';
import { VILLAGE_DECORATIONS, type MapId, type MinigameId, type RoomKind } from '@psv/shared';
import { create } from 'zustand';
import { applyPlayReward, isBetterScore, pickVillageCode } from '@/minigames/rewards';
import { api } from '@/net/api';
import { useProgressStore } from './progress';
import { refreshRankings } from './rankings';

/** 화면 값. 새 화면은 여기에 값을 더하고 App.tsx의 분기에 꽂는다 */
export type Screen =
  | 'onboarding'
  | 'lobby'
  | 'sandbox'
  | 'minigame'
  | 'minigameResult'
  | 'rankings'
  | 'wardrobe'
  | 'collection'
  /** 멀티 미니게임 "분신 씅질이"(접속·대기실·판·결과는 `@/store/clone`이 가른다) */
  | 'clone';

export interface RoomInfo {
  kind: RoomKind;
  mapId: MapId;
  villageCode: string | null;
}

export interface MinigameSession {
  id: MinigameId;
  /** error: 불러오기 실패(HUD가 안내하고 나가기만 남긴다) */
  status: 'loading' | 'playing' | 'error';
}

/** 결과 화면이 읽는 이번 판 정보. submit이 'sending'인 동안 씅코인·신기록은 아직 정해지지 않았다 */
export interface MinigameOutcome {
  id: MinigameId;
  score: number;
  durationMs: number;
  /** 이번 판 전의 내 최고 기록 */
  previousBest: number | null;
  /** accepted: 서버 인정 / rejected: 서버가 불가능한 점수로 거부 / offline: 서버에 못 보냄(기기에만 기록) */
  submit: 'sending' | 'accepted' | 'rejected' | 'offline';
  newRecord: boolean;
  coin: number;
  rankGlobal: number | null;
  /** 이번 판이 쌓인 친구 마을. 쌓일 마을이 없었거나 서버가 받지 않았으면 null */
  village: { code: string; plays: number; decorationName: string | null } | null;
  /** 점수와 함께 친구 마을 코드를 보냈는지(village가 null이어도 마을이 있는 사람과 없는 사람을 가른다) */
  villageCodeSent: boolean;
}

interface SessionState {
  screen: Screen;
  room: RoomInfo | null;
  settingsOpen: boolean;
  /** 진행 중인 미니게임(화면 'minigame') */
  minigame: MinigameSession | null;
  lastOutcome: MinigameOutcome | null;
  /** 미니게임을 마치거나 나가면 돌아갈 화면 */
  returnTo: Screen;
  /** 랭킹을 닫으면 돌아갈 화면 */
  rankingsFrom: Screen;
  /** 옷장·도감을 닫으면 돌아갈 화면 */
  closetFrom: Screen;
  goTo(screen: Screen): void;
  setSettingsOpen(open: boolean): void;
  /** 방에 들어갔다(`@/store/room`의 enterRoom이 부른다): 방 정보를 두고 샌드박스 화면으로 */
  enterSandbox(room: RoomInfo): void;
  /** 방을 나왔다(직접 나감·밀려남·연결 끊김): 방 정보를 지우고 로비로. 미니게임·랭킹 중이면 돌아갈 곳만 로비로 바꾼다 */
  leaveSandbox(): void;
  /** 미니게임 입구(샌드박스)·딥링크가 부른다 */
  startMinigame(id: MinigameId): void;
  /** 도중 나가기: 확인 없이 바로, 기록 없음 */
  quitMinigame(): void;
  /** 결과 화면에서 "마을로" */
  leaveMinigame(): void;
  openRankings(): void;
  closeRankings(): void;
  openWardrobe(): void;
  openCollection(): void;
  /** 옷장·도감 닫기(연 화면으로 돌아감) */
  closeWardrobe(): void;
  closeCollection(): void;
}

let abortRun: (() => void) | null = null;
let runToken = 0;

const IN_MINIGAME: readonly Screen[] = ['minigame', 'minigameResult'];

export const useSessionStore = create<SessionState>()((set, get) => ({
  screen: useProgressStore.getState().progress ? 'lobby' : 'onboarding',
  room: null,
  settingsOpen: false,
  minigame: null,
  lastOutcome: null,
  returnTo: 'lobby',
  rankingsFrom: 'lobby',
  closetFrom: 'lobby',
  goTo: (screen) => set({ screen }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  enterSandbox: (room) => set({ room, screen: 'sandbox' }),
  leaveSandbox() {
    const { screen, returnTo, rankingsFrom, closetFrom } = get();
    const away = (s: Screen): Screen => (s === 'sandbox' ? 'lobby' : s);
    set({
      room: null,
      screen: away(screen),
      returnTo: away(returnTo),
      rankingsFrom: away(rankingsFrom),
      closetFrom: away(closetFrom),
    });
  },

  startMinigame(id) {
    abortRun?.();
    const token = ++runToken;
    const { screen, returnTo } = get();
    set({
      screen: 'minigame',
      minigame: { id, status: 'loading' },
      returnTo: IN_MINIGAME.includes(screen) ? returnTo : screen,
    });
    const stillMine = () => token === runToken;
    const failed = () => {
      if (stillMine()) set({ minigame: { id, status: 'error' } });
    };
    void import('@/minigames/runner').then(({ runMinigame }) => {
      if (!stillMine()) return;
      abortRun = runMinigame(id, {
        onStarted: () => {
          if (stillMine()) set({ minigame: { id, status: 'playing' } });
        },
        onFinished: (result) => {
          abortRun = null;
          if (stillMine()) finishMinigame(id, result.score, result.durationMs, token);
        },
        onError: () => {
          abortRun = null;
          failed();
        },
      });
    }, failed);
  },

  quitMinigame() {
    runToken++;
    abortRun?.();
    abortRun = null;
    set({ screen: get().returnTo, minigame: null });
  },

  leaveMinigame() {
    runToken++;
    set({ screen: get().returnTo, minigame: null, lastOutcome: null });
  },

  openRankings() {
    const { screen } = get();
    if (screen === 'rankings') return;
    set({ screen: 'rankings', rankingsFrom: screen });
  },

  closeRankings() {
    set({ screen: get().rankingsFrom });
  },

  openWardrobe: () => openCloset('wardrobe'),
  openCollection: () => openCloset('collection'),
  closeWardrobe: () => set({ screen: get().closetFrom }),
  closeCollection: () => set({ screen: get().closetFrom }),
}));

function openCloset(target: 'wardrobe' | 'collection'): void {
  const { screen } = useSessionStore.getState();
  if (screen === 'wardrobe' || screen === 'collection') return;
  useSessionStore.setState({ screen: target, closetFrom: screen });
}

function finishMinigame(id: MinigameId, score: number, durationMs: number, token: number): void {
  const progress = useProgressStore.getState().progress;
  const previousBest = progress?.bestScores[id] ?? null;
  const outcome: MinigameOutcome = {
    id,
    score,
    durationMs,
    previousBest,
    submit: 'sending',
    newRecord: false,
    coin: 0,
    rankGlobal: null,
    village: null,
    villageCodeSent: false,
  };
  useSessionStore.setState({ screen: 'minigameResult', minigame: null, lastOutcome: outcome });
  void submitOutcome(outcome, token);
}

async function submitOutcome(outcome: MinigameOutcome, token: number): Promise<void> {
  const { id, score, durationMs } = outcome;
  const progress = useProgressStore.getState().progress;
  const settle = (patch: Partial<MinigameOutcome>) => {
    if (token === runToken) useSessionStore.setState({ lastOutcome: { ...outcome, ...patch } });
  };
  // 서버도 거를 값이면 보내지 않는다(기록·보상 없음)
  if (!progress || !isPlausibleScore(id, score, durationMs)) {
    settle({ submit: 'rejected' });
    return;
  }

  const villageCode = pickVillageCode(useSessionStore.getState().room, progress.villageCodes);
  const res = await api.submitScore({
    playerId: progress.playerId,
    nickname: progress.nickname,
    game: id,
    score,
    durationMs,
    ...(villageCode ? { villageCode } : {}),
  });

  if (res.ok && !res.data.accepted) {
    settle({ submit: 'rejected' });
    return;
  }

  const newRecord = isBetterScore(id, score, progress.bestScores[id]);
  const coin = coinReward(id, score);
  useProgressStore.getState().update((p) => applyPlayReward(p, id, score, coin));

  if (!res.ok) {
    settle({ submit: 'offline', newRecord, coin });
    return;
  }
  // 마을 발전(장식·반전)은 서버가 열린 방 상태에 바로 반영하고 샌드박스가 그 변화로 연출한다. 여기서는 결과 화면 안내만 만든다
  const { rankGlobal, village } = res.data;
  settle({
    submit: 'accepted',
    newRecord,
    coin,
    rankGlobal: rankGlobal ?? null,
    villageCodeSent: villageCode !== undefined,
    village:
      village && villageCode
        ? {
            code: villageCode,
            plays: village.plays,
            decorationName:
              village.decorationIndex === null
                ? null
                : (VILLAGE_DECORATIONS[village.decorationIndex]?.name ?? null),
          }
        : null,
  });
  refreshRankings(id);
}
