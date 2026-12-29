import { cloneTicks } from '@psv/game-core';
import {
  CLONE_GAME_ID,
  CLONE_TUNING,
  RECONNECT_GRACE_SEC,
  type CloneAct,
  type CloneMapId,
  type CloneMemberView,
  type ClonePhase,
  type CloneServerMessages,
} from '@psv/shared';
import { create } from 'zustand';
import type { CloneRoomHandle } from '@/net/cloneRoom';
import type { JoinFailure } from '@/net/room';
import { cloneToken } from '@/net/roomToken';
import type { CloneHudStatus, CloneScene, CloneSceneHooks } from '@/render/clone/types';
import { usePrefsStore } from './prefs';
import { useProgressStore } from './progress';
import { refreshRankings } from './rankings';
import { enterRoom, leaveRoom, useRoomStore } from './room';
import { useSessionStore } from './session';

export type CloneResult = CloneServerMessages['result'];
/** 들어가지 못했거나(JoinFailure) 들어간 뒤에 끊긴 이유 */
export type CloneProblem = JoinFailure | 'replaced' | 'lost';
type Identity = CloneServerMessages['identities']['players'][number];

export interface CloneState {
  stage: 'idle' | 'joining' | 'joined' | 'failed' | 'leaving';
  problem: CloneProblem | null;
  /** 게임 방이 있는 친구 마을 코드. 마을로 돌아갈 곳이기도 하다 */
  code: string | null;
  connection: 'connected' | 'reconnecting';
  selfId: string | null;
  phase: ClonePhase;
  matchId: string;
  /** 이번(또는 방금 끝난) 판의 맵 */
  map: CloneMapId | '';
  /** 다음 판에 고른 맵. '' = 무작위 */
  pick: CloneMapId | '';
  members: readonly CloneMemberView[];
  /** 3·2·1, 0이면 "시작!", null이면 숨김 */
  countdown: number | null;
  /** 이번 판에 내가 먹은 그릇 수 */
  eaten: number;
  /** 진행 막대를 보일 내 동작 */
  doing: 'eat' | 'stun' | null;
  /** 탈락한 뒤에만: 남은 사람들의 씅질이 */
  identities: readonly Identity[];
  /** "북어를 챙겼다" 알림이 떠 있는 그릇 번호. 새로 온 것이 앞이다 */
  noticed: readonly number[];
  scene: 'idle' | 'loading' | 'ready' | 'error';
  status: CloneHudStatus | null;
  /** 띄운 결과 카드 */
  result: CloneResult | null;
  /** 결과가 왔고 마지막 연출이 끝나기를 기다린다 */
  resultPending: boolean;
  /** 결과 카드를 닫은 판 */
  dismissed: string;
  /** 결과 없이 판이 끊겨 대기실로 돌아왔다(서버 재시작) */
  interrupted: boolean;
  /** 판 중 "마을로"의 확인 대화상자 */
  confirmLeave: boolean;
}

const INITIAL: CloneState = {
  stage: 'idle',
  problem: null,
  code: null,
  connection: 'connected',
  selfId: null,
  phase: 'lobby',
  matchId: '',
  map: '',
  pick: '',
  members: [],
  countdown: null,
  eaten: 0,
  doing: null,
  identities: [],
  noticed: [],
  scene: 'idle',
  status: null,
  result: null,
  resultPending: false,
  dismissed: '',
  interrupted: false,
  confirmLeave: false,
};

export const useCloneStore = create<CloneState>()(() => INITIAL);

/** 어느 화면을 띄울지. 접속 중·실패는 대기실 화면이 안내한다 */
export function cloneViewOf(s: CloneState): 'lobby' | 'game' | 'result' {
  if (s.stage !== 'joined') return 'lobby';
  if (s.result) return 'result';
  if (s.phase === 'playing' || s.resultPending) return 'game';
  // 결과 메시지는 상태보다 늦게 온다. 그사이 대기실이 비치지 않게 장면이 있으면 둔다
  if (s.phase === 'result' && s.scene !== 'idle' && s.dismissed !== s.matchId) return 'game';
  return 'lobby';
}

/** "시작!"을 보여 두는 시간 */
const GO_MS = 800;
/** 이미 붙어 있는 자리의 퇴장 답을 기다리는 가장 긴 시간 */
const LEAVE_WAIT_MS = 3000;

let handle: CloneRoomHandle | null = null;
let unbind: (() => void)[] = [];
let joinSeq = 0;
let joining: Promise<void> | null = null;
let resultTimer: ReturnType<typeof setTimeout> | undefined;
/** 그릇 번호 → 그 알림을 거둘 타이머 */
const noticeTimers = new Map<number, ReturnType<typeof setTimeout>>();

// ---- 장면: 판이 시작하면 만들고 대기실로 돌아가면 해제한다 ----

let scene: CloneScene | null = null;
let sceneSeq = 0;
let sceneMatch = '';
let offKeys: (() => void)[] = [];
let punchEl: HTMLElement | null = null;
let punchWait = 0;
let waysEl: HTMLElement | null = null;

/** 냥펀치 버튼의 대기 표시 요소를 건다. 장면이 프레임마다 `--wait`(1→0)를 직접 쓴다 */
export function bindPunchWait(el: HTMLElement | null): void {
  punchEl = el;
  el?.style.setProperty('--wait', String(punchWait));
}

function drawPunchWait(ratio: number): void {
  if (ratio === punchWait) return;
  punchWait = ratio;
  punchEl?.style.setProperty('--wait', String(ratio));
}

/** 그릇 알림의 화살표들을 감싼 요소를 건다. 장면이 프레임마다 그릇의 방향 `--bowl-번호`를 직접 쓴다 */
export function bindBowlWays(el: HTMLElement | null): void {
  waysEl = el;
}

const hooks: CloneSceneHooks = {
  isActive() {
    const { screen, settingsOpen } = useSessionStore.getState();
    const { confirmLeave, result } = useCloneStore.getState();
    return screen === 'clone' && !settingsOpen && !confirmLeave && !result;
  },
  setStatus: (status) => useCloneStore.setState({ status }),
  drawPunchWait,
  noticedBowls: () => useCloneStore.getState().noticed,
  drawBowlWay: (bowl, way) => waysEl?.style.setProperty(`--bowl-${bowl}`, `${way}rad`),
  loadCameraDistance: () => usePrefsStore.getState().cameraDistance,
  saveCameraDistance: (d) => usePrefsStore.getState().set('cameraDistance', d),
};

async function openScene(h: CloneRoomHandle, matchId: string): Promise<void> {
  closeScene();
  sceneMatch = matchId;
  const seq = sceneSeq;
  useCloneStore.setState({ scene: 'loading' });
  try {
    const [{ createCloneScene }, { getStage }] = await Promise.all([
      import('@/render/clone/scene'),
      import('@/render/stage'),
    ]);
    const { input } = await getStage();
    if (seq !== sceneSeq) return;
    const made = await createCloneScene(h, hooks);
    if (seq !== sceneSeq) {
      made.dispose();
      return;
    }
    scene = made;
    offKeys = [
      input.on('jump', () => cloneAct('punch')),
      input.on('use', () => cloneAct('eat')),
      input.on('groom', () => cloneAct('groom')),
      input.on('loaf', () => cloneAct('loaf')),
    ];
    useCloneStore.setState({ scene: 'ready' });
  } catch (e) {
    console.error('분신 씅질이 장면을 만들지 못했다', e);
    if (seq === sceneSeq) useCloneStore.setState({ scene: 'error' });
  }
}

function closeScene(): void {
  sceneSeq++;
  sceneMatch = '';
  for (const off of offKeys) off();
  offKeys = [];
  scene?.dispose();
  scene = null;
  drawPunchWait(0);
  useCloneStore.setState({ scene: 'idle', status: null });
}

function updateScene(h: CloneRoomHandle): void {
  const s = useCloneStore.getState();
  if (s.phase === 'playing') {
    if (sceneMatch !== s.matchId) void openScene(h, s.matchId);
    return;
  }
  // 결과 카드 뒤에는 있던 장면을 그대로 둔다
  const behindResult =
    s.result || s.resultPending || (s.phase === 'result' && s.dismissed !== s.matchId);
  if (!behindResult && sceneMatch !== '') closeScene();
}

export function cloneAct(act: CloneAct): void {
  scene?.act(act);
}

export function cloneRun(on: boolean): void {
  scene?.setRun(on);
}

export function cloneWatchNext(): void {
  scene?.watchNext();
}

export function cloneWatchFree(): void {
  scene?.watchFree();
}

// ---- 방 상태 → 저장소 ----

const memberKey = (list: readonly CloneMemberView[]) =>
  JSON.stringify(list.map((m) => [m.id, m.nickname, m.wins, m.ready, m.role]));

function sync(h: CloneRoomHandle): void {
  const s = h.state;
  const prev = useCloneStore.getState();
  const members: CloneMemberView[] = [];
  s.members.forEach(({ id, nickname, wins, ready, role }) =>
    members.push({ id, nickname, wins, ready, role }),
  );
  const { self, identities } = h.mine;
  const playing = s.phase === 'playing';
  const action = playing && self ? s.cats.get(self.cat)?.action : undefined;
  const countdown = !playing
    ? null
    : s.tick < 0
      ? Math.ceil((-s.tick * CLONE_TUNING.tickMs) / 1000)
      : s.tick < cloneTicks(GO_MS)
        ? 0
        : null;
  // 내가 카드를 보는 사이 새 판이 시작했으면 옛 결과는 치운다
  const stale = playing && prev.matchId !== s.matchId;
  if (stale) clearTimeout(resultTimer);
  // 끝난 판의 알림은 다음 판까지 남기지 않는다
  if (!playing || stale) clearNotices();
  // 판은 늘 결과를 거쳐 끝난다. 바로 대기실이면 서버가 다시 켜져 판이 사라진 것이다
  const cut =
    prev.phase === 'playing' && s.phase === 'lobby' && !prev.result && !prev.resultPending;
  useCloneStore.setState({
    selfId: h.sessionId,
    phase: s.phase,
    matchId: s.matchId,
    map: s.map,
    pick: s.pick,
    members: memberKey(members) === memberKey(prev.members) ? prev.members : members,
    countdown,
    eaten: self?.eaten.length ?? 0,
    doing: action === 'eat' || action === 'stun' ? action : null,
    identities: identities?.players ?? INITIAL.identities,
    ...(cut && { interrupted: true, confirmLeave: false }),
    ...(playing && { interrupted: false }),
    ...(stale && { result: null, resultPending: false, confirmLeave: false }),
  });
  updateScene(h);
}

function onBugeo({ bowl }: CloneServerMessages['bugeo']): void {
  const others = () => useCloneStore.getState().noticed.filter((b) => b !== bowl);
  clearTimeout(noticeTimers.get(bowl));
  useCloneStore.setState({ noticed: [bowl, ...others()] });
  const hide = () => useCloneStore.setState({ noticed: others() });
  noticeTimers.set(bowl, setTimeout(hide, CLONE_TUNING.bugeo.noticeShowMs));
}

function clearNotices(): void {
  for (const timer of noticeTimers.values()) clearTimeout(timer);
  noticeTimers.clear();
  if (useCloneStore.getState().noticed.length > 0) useCloneStore.setState({ noticed: [] });
}

/** 판마다 한 번만 더하고 이번에 새로 더한 몫을 돌려준다. 받은 판은 코인과 함께 진행에 남아 백업된다 */
function payCoin({ matchId, coin }: CloneResult): number {
  const { progress, update } = useProgressStore.getState();
  if (coin <= 0 || !progress || progress.cloneMatchPaid === matchId) return 0;
  update((p) => ({ ...p, coin: p.coin + coin, cloneMatchPaid: matchId }));
  return coin;
}

function onResult(message: CloneResult): void {
  // 카드의 coin은 새로 받은 몫이다. 다시 온 결과면 0
  const result = { ...message, coin: payCoin(message) };
  const s = useCloneStore.getState();
  const { matchId } = result;
  if (s.dismissed === matchId || s.result?.matchId === matchId || s.resultPending) return;
  refreshRankings(CLONE_GAME_ID);
  // 끊긴 사이 끝난 판의 결과가 뒤늦게 왔다
  if (s.interrupted) useCloneStore.setState({ interrupted: false });
  const show = () =>
    useCloneStore.setState({ result, resultPending: false, confirmLeave: false, countdown: null });
  // 마지막 홀로그램이 꺼지는 것을 보여 준 뒤에 띄운다. 장면 없이 들어온 사람은 바로 본다
  if (sceneMatch !== matchId) {
    show();
    return;
  }
  useCloneStore.setState({ resultPending: true });
  resultTimer = setTimeout(show, CLONE_TUNING.vanish.residentMs);
}

function bind(h: CloneRoomHandle): void {
  handle = h;
  unbind = [
    h.onPatch(() => sync(h)),
    h.onEvent('result', onResult),
    h.onEvent('bugeo', onBugeo),
    h.onStatus((status, reason) => {
      if (status === 'closed') {
        detach();
        useCloneStore.setState({
          ...INITIAL,
          code: h.code,
          stage: 'failed',
          problem: reason === 'replaced' ? 'replaced' : 'lost',
        });
      } else if (status !== 'connecting') {
        useCloneStore.setState({ connection: status });
      }
    }),
  ];
  useCloneStore.setState({ stage: 'joined', selfId: h.sessionId });
  if (h.state.members.size > 0) sync(h);
  if (h.mine.result) onResult(h.mine.result);
  void import('@/render/clone/scene').then(
    (m) => m.preloadCloneScene(),
    () => undefined,
  );
}

/** 붙어 있던 자리의 퇴장. 답이 늦게 닿아도 그 뒤에 잡는 자리에는 영향이 없어 오래 기다리지 않는다 */
function settle(leaving: Promise<void> | undefined): Promise<unknown> {
  return Promise.race([
    leaving?.catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, LEAVE_WAIT_MS)),
  ]);
}

function detach(): void {
  for (const off of unbind) off();
  unbind = [];
  handle = null;
  clearTimeout(resultTimer);
  clearNotices();
  closeScene();
}

// ---- 드나들기 ----

async function join(code: string, seq: number): Promise<void> {
  // 마을 자리를 먼저 비운다. 남겨 두면 서버가 게임에 들어온 순간 마을을 끊는다
  await settle(leaveRoom());
  const progress = useProgressStore.getState().progress;
  if (!progress || seq !== joinSeq) return;
  // 청크를 못 받으면(오프라인) 네트워크 실패와 같다
  const nets = await Promise.all([import('@/net/cloneRoom'), import('@/net/room')]).catch(
    () => null,
  );
  if (!nets) {
    if (seq === joinSeq) useCloneStore.setState({ stage: 'failed', problem: 'NETWORK' });
    return;
  }
  const [{ joinClone }, { joinFailureOf }] = nets;
  let h: CloneRoomHandle;
  try {
    const { playerId, nickname, gender, outfit } = progress;
    h = await joinClone({ code, playerId, nickname: nickname.trim(), gender, outfit });
  } catch (e) {
    if (seq === joinSeq) useCloneStore.setState({ stage: 'failed', problem: joinFailureOf(e) });
    return;
  }
  // 기다리는 동안 나갔거나 다시 들어갔다
  if (seq !== joinSeq) {
    void h.leave();
    return;
  }
  bind(h);
}

/** 게임 들어가기: 마을에 있으면 나온 뒤 그 마을 코드의 게임 방으로 간다. 실패는 게임 화면이 안내한다 */
export async function enterClone(code: string): Promise<void> {
  if (!useProgressStore.getState().progress) return;
  const seq = ++joinSeq;
  const old = handle;
  detach();
  useCloneStore.setState({ ...INITIAL, stage: 'joining', code });
  // 마을을 나오는 동안 로비가 비치지 않게 화면부터 바꾼다
  useSessionStore.getState().goTo('clone');
  joining = (async () => {
    await settle(old?.leave());
    await join(code, seq);
  })();
  await joining;
}

export function retryClone(): void {
  const { code } = useCloneStore.getState();
  if (code) void enterClone(code);
}

/** 마을로 나가기: 게임 방을 나와 같은 친구 마을의 아치 앞으로 간다. 못 들어가면 로비로 */
export async function leaveClone(): Promise<void> {
  const { code, stage } = useCloneStore.getState();
  if (stage === 'leaving') return;
  joinSeq++;
  const old = handle;
  detach();
  // 돌아가다 멈춰 새로고침하면 게임이 아니라 마을 쪽으로 가게
  cloneToken.clear();
  useCloneStore.setState({ ...INITIAL, code, stage: 'leaving' });
  await settle(old?.leave());
  // 붙는 중이던 입장은 끝나거나 실패할 때까지 기다린다. 늦게 붙은 게임 자리는 마을 자리를 끊는다
  await joining?.catch(() => undefined);
  cloneToken.clear();
  let failed = true;
  if (code) {
    const back = { kind: 'friend' as const, map: 'parkseung' as const, code, fromClone: true };
    failed = (await enterRoom(back)) !== null;
  }
  useCloneStore.setState(INITIAL);
  if (failed) {
    useRoomStore.setState({ closeReason: 'lost' });
    useSessionStore.getState().goTo('lobby');
  }
}

/** 앱 시작 때 한 번: 새로고침 전에 게임 방에 있었으면 유예 안에는 게임으로, 지났으면 마을의 아치 앞으로 가고 true */
export function resumeClone(): boolean {
  if (useCloneStore.getState().stage !== 'idle') return true;
  const saved = cloneToken.read();
  if (!saved || !useProgressStore.getState().progress) return false;
  if (cloneToken.fresh(RECONNECT_GRACE_SEC * 1000)) void enterClone(saved.code);
  else {
    useCloneStore.setState({ code: saved.code });
    useSessionStore.getState().goTo('clone');
    void leaveClone();
  }
  return true;
}

// ---- 대기실·결과 ----

export function cloneReady(on: boolean): void {
  handle?.send('ready', { on });
}

export function clonePickMap(map: CloneMapId | null): void {
  handle?.send('pickMap', { map });
}

/** "한 판 더": 카드를 닫고 대기실로 */
export function cloneAgain(): void {
  const { result } = useCloneStore.getState();
  if (!handle || !result) return;
  useCloneStore.setState({ result: null, dismissed: result.matchId });
  handle.send('again', {});
  updateScene(handle);
}

export function setConfirmLeave(confirmLeave: boolean): void {
  useCloneStore.setState({ confirmLeave });
}
