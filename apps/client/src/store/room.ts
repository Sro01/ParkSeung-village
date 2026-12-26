import { levelForPoints } from '@psv/game-core';
import {
  cleanChatText,
  DEFAULT_OUTFIT,
  EVENT_MAP,
  PRESET_PHRASES,
  RECONNECT_GRACE_SEC,
  type JoinOptions,
  type MapId,
  type PlayerProgress,
  type RoomKind,
} from '@psv/shared';
import { api, type ApiResult } from '@/net/api';
import type * as netRoom from '@/net/room';
import type { CloseReason, JoinFailure, RoomHandle } from '@/net/room';
import { resumableRoom } from '@/net/roomToken';
import type { SandboxScene } from '@/render/sandbox/sandboxScene';
import {
  bindCatFlow,
  closeCatMenu,
  floatsCovered,
  pressActKey,
  setFloats,
  setSceneStatus,
  showToast,
  useCatStore,
} from './cat';
import { decorationToast, revealDecision } from './catFlow';
import {
  bindHome,
  driveHomeScene,
  flushHomeLayout,
  placeAt,
  selectFurniture,
  useHomeStore,
} from './home';
import type { Destination } from './home';
import { bindHouse, useHouseStore } from './house';
import { chatEl, drawSandboxMinimap, floatEl, useSandboxHud } from './hud';
import { toggleView, usePrefsStore } from './prefs';
import { useProgressStore } from './progress';
import { EMPTY_ROOM, useRoomStore, type ChatEntry } from './roomState';
import { useSessionStore } from './session';
import { bindSnow, pressRollSnow, setSnow, throwSnow } from './snow';
import { bindTreats, drawRoast } from './treats';

export type { CloseReason, JoinFailure } from '@/net/room';
export { useRoomStore, type ChatEntry, type RoomSummary } from './roomState';

export interface RoomRequest {
  kind: RoomKind;
  map: MapId;
  /** 친구 마을 코드(소문자·공백·하이픈 허용, 서버가 정규화) */
  code?: string;
  /** map이 myroom일 때 들어갈 집(homeId). 없으면 내 집 */
  home?: string;
  /** map이 parkseung일 때 방금 나온 집(homeId) */
  fromHome?: string;
  /** 방금 떠나온 맵. 다시 붙거나 로비에서 들어올 때는 없다 */
  fromMap?: MapId;
}

/** 채팅 로그에 남기는 최근 대화 수 */
export const CHAT_LOG_LIMIT = 30;

let handle: RoomHandle | null = null;
let unbind: (() => void)[] = [];
let joinSeq = 0;
let chatKey = 0;

function joinOptionsFor(p: PlayerProgress, req: RoomRequest): JoinOptions {
  return {
    kind: req.kind,
    map: req.map,
    ...(req.kind === 'friend' ? { code: req.code ?? '' } : {}),
    ...(req.home ? { home: req.home } : {}),
    ...(req.fromHome ? { fromHome: req.fromHome } : {}),
    ...(req.fromMap ? { fromMap: req.fromMap } : {}),
    playerId: p.playerId,
    nickname: p.nickname.trim(),
    gender: p.gender,
    outfit: p.outfit,
    level: levelForPoints(p.affinityPoints).level,
  };
}

/** 진행의 villageCodes에서 그 코드를 맨 뒤(= 가장 최근 마을)로 옮긴다 */
function rememberVillage(code: string): void {
  useProgressStore
    .getState()
    .update((p) =>
      p.villageCodes.at(-1) === code
        ? p
        : { ...p, villageCodes: [...p.villageCodes.filter((c) => c !== code), code] },
    );
}

function pushChat(from: string, text: string, kind: ChatEntry['kind']): void {
  const { residents, chatLog } = useRoomStore.getState();
  const entry: ChatEntry = { key: ++chatKey, from, name: residents[from] ?? '주민', text, kind };
  useRoomStore.setState({ chatLog: [...chatLog, entry].slice(-CHAT_LOG_LIMIT) });
}

function setResident(id: string, nickname: string | null): void {
  const residents = { ...useRoomStore.getState().residents };
  if (nickname === null) delete residents[id];
  else residents[id] = nickname;
  useRoomStore.setState({ residents, playerCount: Object.keys(residents).length });
}

// ---- 샌드박스 3D 씬: 방과 수명을 같이한다(미니게임·랭킹 화면 동안에도 해제하지 않고 무대 아래에 둔다) ----

let scene: SandboxScene | null = null;
let sceneSeq = 0;
let offStores: (() => void) | null = null;

function openSandbox(h: RoomHandle): void {
  closeSandbox();
  const seq = ++sceneSeq;
  const progress = useProgressStore.getState().progress;
  useSandboxHud.setState({ scene: 'loading', action: null, floats: [], playerMenu: null });
  const look = {
    gender: progress?.gender ?? 'female',
    outfit: progress?.outfit ?? DEFAULT_OUTFIT,
  };
  void import('@/render/sandbox/sandboxScene')
    .then((m) =>
      m.createSandbox(h, look, {
        isActive: () => {
          const s = useSessionStore.getState();
          return (
            s.screen === 'sandbox' &&
            !s.settingsOpen &&
            !useSandboxHud.getState().reveal &&
            !useHouseStore.getState().confirm
          );
        },
        setStatus: setSceneStatus,
        setSnow,
        pressThrow: () => {
          if (!floatsCovered()) throwSnow();
        },
        pressRoll: () => {
          if (!floatsCovered()) pressRollSnow();
        },
        pressJump,
        setFloats,
        floatEl,
        chatEl,
        pressAction: pressActKey,
        isPatting: () => useCatStore.getState().patMash !== null,
        drawMinimap: drawSandboxMinimap,
        drawRoast,
        toggleMinimap: () => {
          const hud = useSandboxHud.getState();
          hud.setMinimapExpanded(!hud.minimapExpanded);
        },
        openPlayerMenu: (id, nickname) => useSandboxHud.getState().setPlayerMenu({ id, nickname }),
        decorationsShown: (ids) => {
          // 이벤트 맵에는 마을 장식이 보이지 않는다
          if (h.map === EVENT_MAP) return;
          for (const id of ids) {
            const text = decorationToast(id);
            if (text) showToast(text);
          }
        },
        revealPhase: (phase, canSkip) =>
          useSandboxHud.setState({ reveal: phase ? { phase, canSkip } : null }),
        loadCameraDistance: () => usePrefsStore.getState().cameraDistance,
        isFirstPerson: () => usePrefsStore.getState().firstPerson,
        toggleView,
        saveCameraDistance: (d) => usePrefsStore.getState().set('cameraDistance', d),
        selectFurniture,
        placeFurniture: placeAt,
        placementProblem: (problem) => useHomeStore.setState({ problem }),
      }),
    )
    .then(
      (s) => {
        if (seq !== sceneSeq) {
          s.dispose();
          return;
        }
        scene = s;
        s.setBlocked(useRoomStore.getState().blocked);
        const offRoom = useRoomStore.subscribe((now, prev) => {
          if (now.blocked !== prev.blocked) s.setBlocked(now.blocked);
        });
        // 옷장·설정에서 바꾼 옷·성별, 새 자국, 자국 표시 설정을 내 캐릭터에 반영한다
        const marks = () =>
          s.setMyMarks(
            useProgressStore.getState().progress?.biteMarks ?? [],
            usePrefsStore.getState().showBiteMarks,
          );
        marks();
        const offProgress = useProgressStore.subscribe((now, prev) => {
          const a = now.progress;
          const b = prev.progress;
          if (!a) return;
          if (a.gender !== b?.gender || lookKey(a) !== (b && lookKey(b))) {
            s.setLook({ gender: a.gender, outfit: a.outfit });
          }
          if (a.biteMarks !== b?.biteMarks) marks();
        });
        const offPrefs = usePrefsStore.subscribe((now, prev) => {
          if (now.showBiteMarks !== prev.showBiteMarks) marks();
        });
        // 미니게임·랭킹이 위에 뜬 동안 멈춘 이름표가 그 화면 위에 남지 않게
        const onTop = () => useSessionStore.getState().screen === 'sandbox';
        s.setOnTop(onTop());
        const offSession = useSessionStore.subscribe(() => {
          // 미니게임에서 돌아왔을 때 반전을 먼저 걸어야 그사이 생긴 장식이 연출 뒤에 나온다
          maybePlayReveal();
          s.setOnTop(onTop());
        });
        const offHome = driveHomeScene(h, s);
        const offSnow = bindSnow(h, s, showToast);
        offStores = () => {
          offHome();
          offSnow();
          offRoom();
          offSession();
          offProgress();
          offPrefs();
        };
        useSandboxHud.setState({ scene: 'ready' });
        maybePlayReveal();
      },
      (e: unknown) => {
        console.error('샌드박스 씬을 만들지 못했다', e);
        if (seq === sceneSeq) useSandboxHud.setState({ scene: 'error' });
      },
    );
}

function closeSandbox(): void {
  sceneSeq++;
  offStores?.();
  offStores = null;
  scene?.dispose();
  scene = null;
  revealPlaying = false;
  useSandboxHud.setState({
    scene: 'idle',
    action: null,
    floats: [],
    playerMenu: null,
    reveal: null,
    travel: null,
  });
}

/** 점프 버튼·키 */
export function pressJump(): void {
  if (!floatsCovered()) scene?.jump();
}

/** 반전 연출 건너뛰기(3초 뒤부터 버튼이 보인다) */
export function skipReveal(): void {
  scene?.skipReveal();
}

// ---- 반전 연출: 친구 마을 박승마을 방에서 마을마다 한 번(접속 중 reveal, 또는 반전 뒤 처음 들어옴) ----

// 이번 접속에서 이미 연출을 시작한 마을(같은 코드로 두 번 틀지 않는다). 끝까지 보면 진행 revealSeen에 남는다
const revealHandled = new Set<string>();
let revealPending: string | null = null;
let revealPlaying = false;

function considerReveal(trigger: 'live' | 'enter'): void {
  const h = handle;
  const p = useProgressStore.getState().progress;
  if (!h || !p) return;
  const code = h.code ?? '';
  const ok = revealDecision({
    trigger,
    kind: h.kind,
    map: h.map,
    code,
    revealed: h.state.revealed,
    revealSeen: p.revealSeen,
    handled: revealHandled,
  });
  if (!ok) return;
  revealHandled.add(code);
  revealPending = code;
  maybePlayReveal();
}

/** 씬이 준비됐고 샌드박스가 맨 위일 때 튼다(미니게임 중에 왔으면 돌아온 직후) */
function maybePlayReveal(): void {
  const s = scene;
  const code = revealPending;
  if (!s || !code || revealPlaying || useSessionStore.getState().screen !== 'sandbox') return;
  revealPlaying = true;
  revealPending = null;
  closeCatMenu();
  void s.playReveal().then(() => {
    revealPlaying = false;
    // 건너뛰어도 본 것으로 친다: 다음 입장 조건(공개 101동)과 서버 백업에 남는다
    useProgressStore
      .getState()
      .update((p) =>
        p.revealSeen.includes(code) ? p : { ...p, revealSeen: [...p.revealSeen, code] },
      );
    if (scene === s) showToast('101동 앞마당이 열렸다!');
  });
}

// ---- 방 옮기기: 포털·집 문(같은 마을의 다른 맵 방), 이전 코드로 사람이 바뀌었을 때 ----

const TRAVEL_FAILURES: Partial<Record<JoinFailure, string>> = {
  NOT_REVEALED: '아직 101동에 갈 수 없어요',
  VILLAGE_FULL: '그쪽이 꽉 찼어요. 잠시 뒤 다시 와 주세요',
  NO_HOME: '그 집을 찾지 못했어요',
  EVENT_ENDED: '크리스마스 이벤트가 끝났어요',
};

/**
 * 지금 진행의 주인으로 들어간다. 기다리는 동안 이전 코드로 사람이 바뀌었으면 옛 사람으로 들어간 자리를 버리고 다시 들어간다
 */
async function joinAsMe(net: typeof netRoom, req: RoomRequest): Promise<RoomHandle> {
  for (;;) {
    const p = useProgressStore.getState().progress;
    if (!p) throw new Error('진행이 없다');
    const h = await net.joinVillage(joinOptionsFor(p, req));
    if (useProgressStore.getState().progress?.playerId === p.playerId) return h;
    await h.leave().catch(() => undefined);
  }
}

const villageOf = (h: RoomHandle) => ({ kind: h.kind, ...(h.code ? { code: h.code } : {}) });
const placeOf = (h: RoomHandle): RoomRequest => ({
  ...villageOf(h),
  map: h.map,
  ...(h.home ? { home: h.home } : {}),
});

/** 같은 마을의 다른 맵이나 누군가의 마이룸으로 옮겨 간다. 못 들어가면 원래 맵으로 돌아온다 */
async function travelTo(to: Destination): Promise<void> {
  if (!handle || handle.map === to.map) return;
  // 못 들어가면 광장이 아니라 서 있던 그 포털이나 문 앞으로 돌아온다
  const door = to.map === 'myroom' && (to.home ?? useHouseStore.getState().homeId);
  await changeRoom(
    { ...villageOf(handle), ...to, fromMap: handle.map },
    {
      ...placeOf(handle),
      fromMap: to.map,
      ...(door ? { fromHome: door } : {}),
    },
  );
}

/** 메뉴에서 바로 가기. 포털과 같이 지금 마을(공개 채널·친구 마을)을 그대로 이어 간다 */
export function travelToMap(map: MapId): void {
  void travelTo({ map });
}

/**
 * 이전 코드로 다른 사람이 됐다. 옛 사람의 연결로 남으면 자리 신청이 거절되고, 끊겼을 때 사라진 사람으로 다시 들어가므로
 * 같은 곳에 새 사람으로 다시 들어간다
 */
function rejoinAsNewPlayer(): void {
  if (!handle) return;
  // 미니게임·옷장이 위에 떠 있으면 새 씬이 그 위를 덮으므로 방만 나간다
  if (useSessionStore.getState().screen !== 'sandbox') void leaveRoom();
  else void changeRoom(placeOf(handle), { ...villageOf(handle), map: 'parkseung' });
}

/**
 * 지금 방을 떠나 `there`에 들어가고, 안 되면 `back`에 들어간다. 서버는 같은 주민의 다른 방 자리를 4100으로 정리하고
 * 그때 재접속 토큰도 지워지므로, 먼저 동의 퇴장한 뒤 들어간다
 */
async function changeRoom(
  there: RoomRequest,
  back: RoomRequest,
  onLost: CloseReason = 'lost',
): Promise<void> {
  const { map } = there;
  const old = handle;
  // 옮기는 동안에는 handle이 비어 있어 두 번 옮기지 않는다
  if (!old) return;
  useSandboxHud.setState({ travel: map, action: null, floats: [] });
  const seq = ++joinSeq;
  void import('@/render/sandbox/sandboxScene').then(
    (m) => m.preloadSandbox(map),
    () => undefined,
  );
  flushHomeLayout();
  // 옛 방이 닫혀도 로비로 가지 않게 구독부터 뗀다(씬은 새 방이 붙을 때까지 그대로 보인다)
  for (const off of unbind) off();
  unbind = [];
  handle = null;
  await old.leave().catch(() => undefined);

  const net = await import('@/net/room').catch(() => null);
  let failure: JoinFailure | null = net ? null : 'NETWORK';
  let lost = onLost;
  let h: RoomHandle | null = null;
  for (const req of net ? [there, back] : []) {
    // 그새 나갔거나 다른 방에 들어가는 중이다
    if (seq !== joinSeq) return;
    try {
      h = await joinAsMe(net!, req);
      break;
    } catch (e) {
      const why = net!.joinFailureOf(e);
      failure ??= why;
      // 돌아올 이벤트 맵도 그새 닫혔다
      if (why === 'EVENT_ENDED') lost = 'eventEnded';
    }
  }
  if (seq !== joinSeq) {
    void h?.leave();
    return;
  }
  if (!h) {
    teardown(lost);
    return;
  }
  useRoomStore.setState({
    ...EMPTY_ROOM,
    status: 'connected',
    kind: h.kind,
    mapId: h.map,
    code: h.code,
  });
  const room = { kind: h.kind, mapId: h.map, villageCode: h.code };
  const session = useSessionStore.getState();
  if (session.screen === 'sandbox') {
    bind(h);
    session.enterSandbox(room);
  } else {
    // 옷장·랭킹을 보던 사람은 그 화면에 둔다. 닫으면 새 마을이 나온다
    useSessionStore.setState({ room });
    bind(h, waitForSandbox);
  }
  // bind가 씅질이 흐름을 비우면서 안내도 지우므로 그 뒤에 띄운다
  if (h.map !== map) {
    showToast(
      failure === 'VILLAGE_FULL' && map === 'myroom'
        ? '그 집이 꽉 찼어요. 잠시 뒤 다시 와 주세요'
        : ((failure && TRAVEL_FAILURES[failure]) ?? '가지 못했어요. 잠시 뒤 다시 해 주세요'),
    );
  }
}

// 화면이 갑자기 바뀐 까닭이라 보통 안내(2.5초)보다 오래 보인다
const EVENT_ENDED_TOAST_MS = 5000;

/** 이벤트가 끝났다: 같은 마을의 박승마을로 돌아간다 */
async function leaveEvent(h: RoomHandle): Promise<void> {
  const village: RoomRequest = { ...villageOf(h), map: 'parkseung', fromMap: h.map };
  await changeRoom(village, village, 'eventEnded');
  if (handle?.map === 'parkseung') {
    showToast('크리스마스 이벤트가 끝나서 박승마을로 돌아왔어요', EVENT_ENDED_TOAST_MS);
  }
}

/** 큰 행동 버튼(HUD). 버튼 내용·누름은 씅질이 흐름 저장소가 정한다 */
export { pressSandboxAction } from './cat';

const lookKey = (p: PlayerProgress) => `${p.outfit.top}|${p.outfit.bottom}|${p.outfit.hat ?? ''}`;

function sendProfile(h: RoomHandle, p: PlayerProgress): void {
  h.send('profile', {
    outfit: p.outfit,
    level: levelForPoints(p.affinityPoints).level,
    gender: p.gender,
  });
}

/**
 * 단계·옷·성별이 바뀌면 서버에 알린다
 * (씅질이가 먼저 다가옴·이름표 칭호·다른 주민 화면의 옷과 성별 모델).
 * 붙을 때마다 지금 값을 한 번 보낸다: 옛 자리로 재접속하거나 처음 옵션으로 다시 입장하면 서버가 옛 값을 들고 있다.
 */
function reportProfile(h: RoomHandle): () => void {
  const sendAll = () => {
    const p = useProgressStore.getState().progress;
    if (!p) return;
    sendProfile(h, p);
  };
  sendAll();
  const offStatus = h.onStatus((status) => {
    if (status === 'connected') sendAll();
  });
  const offProgress = useProgressStore.subscribe((now, prev) => {
    const a = now.progress;
    const b = prev.progress;
    if (!a || !b) return;
    if (
      levelForPoints(a.affinityPoints).level !== levelForPoints(b.affinityPoints).level ||
      lookKey(a) !== lookKey(b) ||
      a.gender !== b.gender
    ) {
      sendProfile(h, a);
    }
  });
  return () => {
    offStatus();
    offProgress();
  };
}

function teardown(reason: CloseReason): void {
  closeSandbox();
  for (const off of unbind) off();
  unbind = [];
  handle = null;
  useRoomStore.setState({ ...EMPTY_ROOM, closeReason: reason === 'left' ? null : reason });
  useSessionStore.getState().leaveSandbox();
}

/** 옷장 등이 3D 무대를 쓰는 동안에는 새 씬이 그 위를 덮으므로, 샌드박스로 돌아올 때 씬을 만든다 */
function waitForSandbox(h: RoomHandle): () => void {
  closeSandbox();
  const off = useSessionStore.subscribe(({ screen }) => {
    if (screen !== 'sandbox') return;
    off();
    openSandbox(h);
  });
  return off;
}

function bind(h: RoomHandle, open: (h: RoomHandle) => (() => void) | void = openSandbox): void {
  handle = h;
  const offOpen = open(h);
  unbind = [
    () => offOpen?.(),
    bindCatFlow(h, (map) => void travelTo({ map })),
    bindHome(h, travelTo),
    bindHouse(h, showToast),
    bindTreats(h, showToast),
    useProgressStore.subscribe((now, prev) => {
      if (now.progress && now.progress.playerId !== prev.progress?.playerId) rejoinAsNewPlayer();
    }),
    h.onEvent('reveal', () => considerReveal('live')),
    h.onEvent('eventEnded', () => void leaveEvent(h)),
    reportProfile(h),
    h.on('self', (selfId) => useRoomStore.setState({ selfId })),
    h.on('playerAdd', (p) => setResident(p.id, p.nickname)),
    h.on('playerChange', (p) => {
      if (useRoomStore.getState().residents[p.id] !== p.nickname) setResident(p.id, p.nickname);
    }),
    h.on('playerRemove', (id) => setResident(id, null)),
    h.on('channelLabel', (channelLabel) => useRoomStore.setState({ channelLabel })),
    h.on('decorations', (ids) => useRoomStore.setState({ decorationCount: ids.length })),
    h.on('revealed', (revealed) => {
      useRoomStore.setState({ revealed });
      if (revealed) considerReveal('enter');
    }),
    h.onEvent('phrase', (m) => {
      const phrase = PRESET_PHRASES.find((p) => p.id === m.id);
      if (phrase) pushChat(m.from, phrase.text, 'phrase');
    }),
    h.onEvent('chat', (m) => pushChat(m.from, m.text, 'chat')),
    h.onStatus((status, reason) => {
      if (status === 'closed') teardown(reason ?? 'lost');
      else useRoomStore.setState({ status });
    }),
  ];
}

/**
 * 방에 들어간다. 성공하면 null을 돌려주고 샌드박스 화면으로 간다(친구 마을이면 그 코드를 villageCodes 맨 뒤로).
 * 실패하면 이유를 돌려준다. SDK는 이때 처음 내려받는다(로비까지의 초기 번들에 넣지 않는다).
 */
export async function enterRoom(req: RoomRequest): Promise<JoinFailure | null> {
  if (!useProgressStore.getState().progress) return 'BAD_OPTIONS';
  const seq = ++joinSeq;
  if (handle) await handle.leave();
  else closeSandbox();
  useRoomStore.setState({ ...EMPTY_ROOM, status: 'connecting' });
  // 방에 붙는 동안 3D 자원을 미리 받는다(못 받아도 입장은 계속)
  void import('@/render/sandbox/sandboxScene').then(
    (m) => m.preloadSandbox(req.map),
    () => undefined,
  );

  // 청크를 못 받으면(오프라인) 네트워크 실패와 같다
  const net = await import('@/net/room').catch(() => null);
  if (!net) {
    if (seq === joinSeq) useRoomStore.setState({ status: 'idle' });
    return 'NETWORK';
  }
  let h: RoomHandle;
  try {
    h = await joinAsMe(net, req);
  } catch (e) {
    if (seq === joinSeq) useRoomStore.setState({ status: 'idle' });
    return net.joinFailureOf(e);
  }
  // 기다리는 동안 다른 입장·나가기가 있었다
  if (seq !== joinSeq) {
    void h.leave();
    return null;
  }
  useRoomStore.setState({ status: 'connected', kind: h.kind, mapId: h.map, code: h.code });
  bind(h);
  if (h.code) rememberVillage(h.code);
  useSessionStore.getState().enterSandbox({ kind: h.kind, mapId: h.map, villageCode: h.code });
  return null;
}

/** 직접 나가기(로비로) */
export async function leaveRoom(): Promise<void> {
  joinSeq++;
  if (handle) {
    flushHomeLayout();
    await handle.leave();
    return;
  }
  // 맵을 옮기던 중이면 옛 방의 씬이 새 방을 기다리며 남아 있다
  closeSandbox();
  useRoomStore.setState({ ...EMPTY_ROOM });
  useSessionStore.getState().leaveSandbox();
}

/** 앱 시작 때 한 번: 새로고침 직전 20초 안에 방에 있었으면 그 방으로 돌아간다(같은 주민·같은 자리) */
export function resumeRoom(): void {
  if (!useProgressStore.getState().progress || useRoomStore.getState().status !== 'idle') return;
  const room = resumableRoom(RECONNECT_GRACE_SEC * 1000);
  if (!room) return;
  void enterRoom({
    kind: room.kind,
    map: room.map,
    ...(room.code ? { code: room.code } : {}),
    ...(room.home ? { home: room.home } : {}),
  }).then((failure) => {
    if (failure === 'EVENT_ENDED') useRoomStore.setState({ closeReason: 'eventEnded' });
  });
}

/** 마을을 새로 만든다. 만든 코드는 바로 내 마을 목록에 넣는다(만든 사람은 서버에서도 구성원) */
export async function createVillage(): Promise<ApiResult<{ code: string }>> {
  const p = useProgressStore.getState().progress;
  if (!p) return { ok: false, error: 'BAD_REQUEST' };
  const res = await api.createVillage(p.playerId);
  if (res.ok) rememberVillage(res.data.code);
  return res;
}

export function sendPhrase(id: string): void {
  handle?.send('phrase', { id });
}

export function sendEmote(id: string): void {
  handle?.send('emote', { id });
}

/** 친구 마을 자유 채팅. 정리한 뒤 1~60자가 아니면 보내지 않고 false */
export function sendChat(text: string): boolean {
  const cleaned = cleanChatText(text);
  if (!handle || handle.kind !== 'friend' || cleaned === null) return false;
  handle.send('chat', { text: cleaned });
  return true;
}

export function toggleBlocked(id: string): void {
  const { blocked, selfId } = useRoomStore.getState();
  if (id === selfId) return;
  useRoomStore.setState({
    blocked: blocked.includes(id) ? blocked.filter((b) => b !== id) : [...blocked, id],
  });
}
