import {
  bumpGlide,
  canStand,
  createGlide,
  createHomeMaps,
  guestSpotByKey,
  homeSeats,
  isPortalArrival,
  mapSeats,
  moveBody,
  onIce,
  perchHeight,
  seatByKey,
  seatsBlockedByCat,
  glideInAir,
  stepGlide,
  stopGlide,
  treatNear,
  turnToward,
  walkSpeed,
  wrapAngle,
  type GuestSpot,
} from '@psv/game-core';
import {
  ENTRANCE_RADIUS,
  EMOTES,
  GROUND_SEAT,
  MAPS,
  PRESET_PHRASES,
  ROOM_LIGHT_ID,
  groundHeight,
  type BodyPart,
  type Gender,
  type HomeStyle,
  type MapId,
  type Outfit,
  type PlacedFurniture,
  type SnowmanLook,
  type TreatKind,
  type Vec2,
} from '@psv/shared';
import { PerspectiveCamera, Scene, Vector3, type Object3D } from 'three';
import { hiss, landThud, meow, purr, setListener } from '@/audio/audio';
import { dragToCameraDelta } from '@/input/cameraDrag';
import { xmasOpen } from '@/platform/xmasEvent';
import { INTERPOLATION_DELAY_MS } from '@/net/interpolation';
import type { PlayerView, RoomHandle } from '@/net/room';
import { loadGltf } from '../assets';
import { createBlobShadow } from '../engine';
import { setMood } from '../pipeline';
import { createFirstPerson } from '../firstPerson';
import { createCameraZoom, createFollowCamera } from '../followCamera';
import { getStage } from '../stage';
import {
  RESIDENT_LABEL_HEIGHT,
  createAvatarManager,
  createResidentView,
  type ResidentView,
  exclusiveOf,
  residentUrl,
  restKindOf,
  type RestKind,
  type ResidentSnapshot,
} from './avatars';
import { createBiteMarkLayer, visibleBiteParts } from './biteMarks';
import type { CatCostume } from './catCostume';
import { createCatSight } from './catSight';
import { CAT_URL, createCatView } from './catView';
import { createDecorationAppear, createDecorationTracker } from './decorations';
import { createHomeEditor, type HomeEditHooks } from './homeEditor';
import { createFloatLayer, type HudLayout } from './floatLayer';
import { createLabelLayer } from './labels';
import {
  buildApartment,
  buildMap,
  propsUrl,
  type Landmark,
  type SwingSeatPose,
} from './mapBuilder';
import { createJumpMotion } from './jumpMotion';
import { createPerchHop } from './perchHop';
import { createSnowPuffs } from './snow/snowPuffs';
import { createSnowPlay, type SnowPlay, type SnowSelf, type SnowStatus } from './snow/snowPlay';
import {
  createSeatMotion,
  followSwing,
  seatPlace,
  sitOnGround,
  type LabelLie,
  type SeatPlace,
} from './seating';
import { createRevealCutscene, type RevealCutscene, type RevealPhase } from './revealCutscene';
import {
  EMPTY_STATUS,
  INTERACTION_CLIPS,
  catInReach,
  cloneGateOf,
  createCatPresence,
  entranceNear,
  floatsNear,
  houseNear,
  jumpUse,
  openPortals,
  placesNear,
  portalNear,
  sameFloats,
  sameStatus,
  statueNear,
  yawToward,
  wailIntervalMs,
  type FloatSpot,
  type SceneStatus,
  type ThingSpot,
} from './sandboxRules';
import { createTreatLayer } from './treats/treatLayer';

export interface SandboxLook {
  gender: Gender;
  outfit: Outfit;
}

/** 씬이 저장소·화면에 알리는 통로(렌더 레이어가 저장소를 직접 가져오지 않게 조립 쪽이 넣어 준다) */
export interface SandboxHooks extends HomeEditHooks {
  /** 화면이 샌드박스이고 대화상자가 닫혀 있다 → 이동·행동 키를 받는다 */
  isActive(): boolean;
  /** 내 주변 상태(입구·집·씅질이 거리·요구·추격·독점·기분)가 바뀔 때만 불린다. 버튼 내용은 조립 쪽이 정한다 */
  setStatus(status: SceneStatus): void;
  /** 내 눈 놀이 상태(눈 놀이 맵에서만). 바뀔 때만 불리고, 맵을 떠나면 null */
  setSnow(status: SnowStatus | null): void;
  /** 눈 던지기 키(F)와 굴리기·놓기 키(R) */
  pressThrow(): void;
  pressRoll(): void;
  /** 점프 키(Space) */
  pressJump(): void;
  /** 물건·장소 위에 띄울 버튼(앞의 것이 먼저). 내용이 바뀔 때만 불린다 */
  setFloats(floats: readonly FloatSpot[]): void;
  /** 화면이 그 버튼에 걸어 둔 요소. 씬이 매 프레임 위치를 쓴다 */
  floatEl(key: string): HTMLElement | undefined;
  /** 화면에서 잰 HUD 자리. 바뀌지 않았으면 같은 객체 */
  hudLayout(): HudLayout | null;
  /** 행동 키(E) */
  pressAction(): void;
  /** 궁디팡팡 연타 중인지(매 프레임 읽는다) */
  isPatting(): boolean;
  /** 초당 약 7번 */
  drawMinimap(frame: {
    me: { x: number; z: number; ry: number } | null;
    others: readonly Vec2[];
    cat: Vec2 | null;
  }): void;
  /** 내 마시멜로의 구워진 정도(0~100). 들고 있는 동안 매 프레임 */
  drawRoast(level: number): void;
  toggleMinimap(): void;
  /** 새 장식이 실제로 나타났다(미니게임·연출 중에 생긴 것은 돌아와서) */
  decorationsShown(ids: readonly string[]): void;
  /** 반전 연출 자막 단계·건너뛰기 가능 여부가 바뀜. null = 연출 끝 */
  revealPhase(phase: RevealPhase | null, canSkip: boolean): void;
  /** 기기에 저장된 마지막 줌 거리(매 프레임 읽는다) */
  loadCameraDistance(): number;
  /** 1인칭으로 보기로 골랐는지(매 프레임 읽는다) */
  isFirstPerson(): boolean;
  /** 시점 키(V) */
  toggleView(): void;
  /** 핀치·휠로 바뀐 줌 거리(초당 2번 이하로 묶어서 불린다) */
  saveCameraDistance(distance: number): void;
}

export interface SandboxScene {
  /** 바라보는 쪽의 알맞은 사람에게 눈덩이를 던진다(눈 놀이 맵에서만) */
  throwSnow(): void;
  /** 뛴다. 뛸 수 없는 때면 아무 일도 하지 않는다 */
  jump(): void;
  /** 지금 화면의 3D만 PNG data URL로(HUD·이름표는 DOM이라 빠진다) */
  capture(): string;
  aimSnow: SnowPlay['aimSnow'];
  endAim: SnowPlay['endAim'];
  /** 1인칭에서 던지기 버튼을 끄는 만큼(px) 화면을 돌린다. 3인칭이면 아무 일도 하지 않는다 */
  turnAim(dx: number, dy: number): void;
  /** 꾸미는 동안 고른 모습을 바로 보인다. null이면 서버 모습으로 돌아간다 */
  previewSnowman(id: string, look: SnowmanLook | null): void;
  /**
   * 이 씬이 화면 맨 위인지. 미니게임·랭킹이 위에 뜨면 프레임이 멈추므로 조립 쪽이 알려 준다
   * → 멈춘 이름표 층을 숨기고 이벤트로 나는 소리(환영 애옹)를 내지 않는다
   */
  setOnTop(onTop: boolean): void;
  /** 내 성별·옷(진행이 바뀌면). 성별이 바뀌면 내 캐릭터를 새로 만든다 */
  setLook(look: SandboxLook): void;
  /** 내 자국(진행의 biteMarks)과 표시 설정. 옷이 덮은 부위는 씬이 뺀다 */
  setMyMarks(marks: readonly BodyPart[], show: boolean): void;
  /**
   * "사실 마을도 아님." 반전 연출을 튼다(박승마을). 연출 동안 내 이동·추적 카메라를 멈춘다.
   * 끝나거나 건너뛰면 풀린다. 이미 연출 중이면 같은 약속을 돌려준다
   */
  playReveal(): Promise<void>;
  /** 3초 뒤부터 건너뛸 수 있다 */
  skipReveal(): void;
  /** 마이룸의 가구 배치(다른 맵에서는 아무 일도 하지 않는다) */
  setHomeLayout(layout: readonly PlacedFurniture[]): void;
  /** 마이룸 벽지·바닥·액자 */
  setHomeStyle(style: HomeStyle): void;
  /** 마이룸에서 꺼 둔 불·가전 id */
  setLightsOff(ids: readonly string[]): void;
  /** 꾸미기 모드: 내 이동·이름표를 멈추고 방 전체를 내려다보며 가구를 끌어 옮긴다 */
  setHomeEdit(editing: boolean, selectedId: string | null): void;
  /** 씬·부품을 모두 해제하고 무대에서 내린다. 방 연결은 건드리지 않는다(방은 `@/store/room`이 닫는다) */
  dispose(): void;
}

const MINIMAP_INTERVAL_MS = 150;
const SOUND_NEAR_M = 10;
const TURN_TAU_MS = 70;
const VIEW_TURN_TAU_MS = 180;
const CAMERA_HEIGHT = 1.3;
// 가린 것이 사라지면 카메라가 천천히 원래 거리로 돌아간다
const SPEED_TAU_MS = 120;
// 걷기와 달리기 사이를 오가는 시간
const RUN_BLEND_MS = 180;
// 달리는 발밑에 이는 가루: 약 두 걸음에 한 번, 이만큼 가까운 주민까지
const RUN_DUST_MS = 180;
const RUN_DUST_NEAR_M = 20;
// 처음 카메라가 바라볼 방향(박승마을은 입구에서 광장 쪽인 동쪽, 나머지는 북쪽)과 높이, 씅질이 옷
const START: Readonly<Record<MapId, { yaw: number; pitch: number; costume?: CatCostume }>> = {
  parkseung: { yaw: -Math.PI / 2, pitch: 0.32 },
  dong101: { yaw: 0, pitch: 0.32 },
  // 고개를 들어 트리 꼭대기 별까지 담는다
  xmas: { yaw: 0, pitch: 0.17, costume: 'santa' },
  myroom: { yaw: 0, pitch: 0.32 },
};
// 방이 좁아 마을만큼 멀어지면 벽 밖에서 보게 된다(저장된 줌은 그대로 둔다)
const HOME_MAX_DISTANCE = 7;
// 가까운 자리·스위치는 매 프레임 찾을 만큼 빨리 바뀌지 않는다
const FLOAT_CHECK_MS = 100;
const CAT_CHECK_MS = 100;
// 내 몸짓이 보이게 이만큼 3인칭으로 비켜 선다: 이모트·씅질이와 놀기, 간식을 다 먹은 뒤
const SHOW_ME_MS = 2200;
const AFTER_TREAT_MS = 900;
// 겨누며 끄는 것은 화면을 끄는 것보다 천천히 돌아 세밀하게 맞춘다
const AIM_TURN = 0.7;
const NO_MARKS: ReadonlySet<BodyPart> = new Set();
const LAND_DUST = { color: 0xd9cdb4, emissive: 0x4a4438 };
const NO_FLOATS: readonly FloatSpot[] = [];

/** 방에 들어가는 동안 미리 받아 둔다(입장 대기와 겹치게). 실패해도 씬을 만들 때 다시 받는다 */
export async function preloadSandbox(mapId: MapId): Promise<void> {
  await Promise.all([
    getStage(),
    mapId === 'myroom' ? import('../home/homeView') : loadGltf(propsUrl(MAPS[mapId])),
    loadGltf(residentUrl('male')),
    loadGltf(residentUrl('female')),
    loadGltf(CAT_URL),
  ]).catch(() => undefined);
}

const toSnapshot = (p: PlayerView): ResidentSnapshot => ({
  ...p,
  rest: null,
  place: null,
  pushing: false,
});

/**
 * 샌드박스 씬 하나(방 하나). 무대에 뷰로 올리고, 매 프레임 내 이동·원격 주민·씅질이·이름표·소리·떠 있는 버튼을 갱신한다.
 * 미니게임이 위에 뜨면 무대가 이 뷰의 프레임 콜백을 멈추므로 내 위치 송신도 멈췄다가 돌아오면 이어 간다.
 */
export async function createSandbox(
  handle: RoomHandle,
  look: SandboxLook,
  hooks: SandboxHooks,
): Promise<SandboxScene> {
  const map = MAPS[handle.map];
  const start = START[map.id];
  const stage = await getStage();
  const { engine, input } = stage;
  const homeLoad =
    map.id === 'myroom'
      ? import('../home/homeView').then(async (m) => ({
          view: await m.buildHome(engine, map),
          roomMood: m.roomMood,
        }))
      : null;
  const loads = await Promise.allSettled([
    homeLoad?.then((h) => h.view) ??
      buildMap(engine, map, { friendVillage: handle.kind === 'friend' }),
    createResidentView(look.gender, look.outfit),
    createCatView({ costume: start.costume }),
  ] as const);
  const [mapLoad, meLoad, catLoad] = loads;
  if (
    mapLoad.status === 'rejected' ||
    meLoad.status === 'rejected' ||
    catLoad.status === 'rejected'
  ) {
    // 하나라도 못 만들면 만든 것을 풀고 실패한다(소품 glb 참조 수가 남지 않게)
    for (const r of loads) if (r.status === 'fulfilled') r.value.dispose();
    throw loads.find((r) => r.status === 'rejected')?.reason;
  }
  const mapView = mapLoad.value;
  let me = meLoad.value;
  const cat = catLoad.value;
  const loadedHome = await homeLoad;

  const scene = new Scene();
  const camera = new PerspectiveCamera(50, 1, 0.1, 300);
  const dust = createSnowPuffs(map.snow ? undefined : LAND_DUST);
  const land = (at: Readonly<{ x: number; y: number; z: number }>) =>
    dust.burst(at.x, at.y + 0.06, at.z, 12, 1.6, 0.065);
  const avatars = createAvatarManager(map, (at) => {
    land(at);
    landThud(at);
  });
  const myShadow = createBlobShadow(0.4);
  const marks = createBiteMarkLayer();
  scene.add(mapView.root, avatars.root, me.root, myShadow, cat.root, dust.mesh);
  scene.background = mapView.background;
  scene.fog = mapView.fog;
  const treats = map.treats
    ? createTreatLayer(
        map,
        map.treats,
        handle,
        (id) => (id === selfId ? me : avatars.get(id)),
        hooks.drawRoast,
      )
    : null;
  if (treats) scene.add(treats.root);
  setMood(scene, mapView.mood);
  const container = engine.renderer.domElement.parentElement ?? document.body;
  const labels = createLabelLayer(container, camera);
  const floatLayer = createFloatLayer(camera, hooks.floatEl, hooks.hudLayout);
  const zoom = createCameraZoom(
    { load: hooks.loadCameraDistance, save: hooks.saveCameraDistance },
    CAMERA_HEIGHT,
  );
  const rig = createFollowCamera(camera, {
    distance: zoom.distance,
    height: zoom.height,
    pitch: start.pitch,
    yaw: start.yaw,
  });
  const eyes = createFirstPerson(camera);

  const snow = map.snow
    ? createSnowPlay(map, handle, avatars, hooks.setSnow, container, camera)
    : null;
  if (snow) scene.add(snow.root);
  const snowSelf: SnowSelf = {
    id: null,
    view: me,
    pose: { x: 0, z: 0, ry: 0 },
    busy: true,
    chased: false,
    ahead: 0,
    look: null,
    hidden: false,
  };

  let homeLayout: readonly PlacedFurniture[] = [];
  let homeStyle: HomeStyle | null = null;
  let lightsOff: ReadonlySet<string> = new Set();
  let seats = mapSeats(map);
  const swingKeys = seats.filter((s) => s.pose === 'swing').map((s) => s.key);
  // 자리 key → 그릴 곳. 배치가 바뀌면 비운다
  const places = new Map<string, SeatPlace | null>();
  const sitUps = new Map<string, SeatPlace | null>();
  const placeOf = (key: string | undefined, rest: RestKind | null = null): SeatPlace | null => {
    if (!key) return null;
    // 누운 채 씅질이를 무릎에 올리면 침대에서 상체를 세운다. 그네는 흔들린 자리를 고쳐 쓰므로 따로 두지 않는다
    const sitUp = rest === 'lapSit' && !swingKeys.includes(key);
    const cache = sitUp ? sitUps : places;
    let place = cache.get(key);
    if (place === undefined) {
      const spot = seatByKey(seats, key);
      place = spot && seatPlace(spot, sitUp);
      cache.set(key, place);
    }
    return place;
  };
  // 바닥에 앉은 주민의 자리(세션 id마다)
  const groundPlaces = new Map<string, SeatPlace>();
  const groundPlace = (id: string, at: Vec2 & { ry: number }): SeatPlace => {
    const place = sitOnGround(groundPlaces.get(id), {
      x: at.x,
      y: groundHeight(map, at),
      z: at.z,
      ry: at.ry,
      tilt: 0,
    });
    groundPlaces.set(id, place);
    return place;
  };
  const home = loadedHome && {
    view: loadedHome.view,
    maps: createHomeMaps(),
    hop: createPerchHop(),
    editor: createHomeEditor(
      engine.renderer.domElement,
      camera,
      loadedHome.view,
      () => homeLayout,
      hooks,
    ),
  };
  const walkMap = home?.maps.walk ?? map;
  const stands = (x: number, z: number) => canStand(walkMap, x, z);
  const maxDistance = home ? HOME_MAX_DISTANCE : Infinity;

  // ---- 상태(프레임 콜백에서 새 객체를 만들지 않도록 재사용) ----
  const players = new Map<string, ResidentSnapshot>();
  const remote: ResidentSnapshot[] = [];
  const pos = { x: map.spawn.x, z: map.spawn.z };
  const next = { x: 0, z: 0 };
  const step = { x: 0, z: 0 };
  const glide = createGlide();
  const dir = { x: 0, z: 0 };
  const pose = { x: 0, z: 0, ry: 0 };
  const focus = { x: 0, y: 0, z: 0 };
  const catPos = { x: 0, z: 0 };
  const minimapOthers: Vec2[] = [];
  const minimapFrame = {
    me: pose,
    others: minimapOthers as readonly Vec2[],
    cat: null as Vec2 | null,
  };
  let ry = start.yaw + Math.PI;
  // 상호작용이 시작될 때 한 번 켜지고, 씅질이 쪽으로 다 돌았거나 걸으면 꺼진다
  let facingCat = false;
  // 마시멜로를 꺼내면 불 쪽으로 한 번 돈다
  let facingFire = false;
  let patting = false;
  // 1인칭으로 골라 두었고 지금 그렇게 볼 수 있다
  let looking = false;
  // 던지기 버튼을 끌어 돌린 만큼. 다음 프레임에 쓴다
  let aimPitch = 0;
  // 이때까지 내 몸짓을 밖에서 보여 준다
  let showMeUntil = 0;
  const showMe = (ms: number) => {
    showMeUntil = Math.max(showMeUntil, performance.now() + ms);
  };
  let speed = 0;
  /** 0 = 걷기, 1 = 달리기 */
  let run = 0;
  let runDustClock = 0;
  const myMotion = createSeatMotion();
  const myJump = createJumpMotion();
  const stand = { x: 0, y: 0, z: 0, ry: 0, tilt: 0 };
  let floats = NO_FLOATS;
  // 지금 떠 있는 가구·소품 버튼. 걷는 동안 붙들려고 다음 번에 넘긴다
  let things: readonly ThingSpot[] = [];
  const catSight = createCatSight(camera);
  const catPresence = createCatPresence();
  let catClock = CAT_CHECK_MS;
  let floatClock = FLOAT_CHECK_MS;
  const takenSeats = new Set<string>();
  let swingRiders = new Set<string>();
  let ridersNow = new Set<string>();
  const swingPose: SwingSeatPose = { x: 0, y: 0, z: 0, tilt: 0 };
  let guestSpot: GuestSpot | null = null;
  let selfId: string | null = null;
  let snapPending = true;
  let arriving = true;
  let outfitKey = '';
  let status = EMPTY_STATUS;
  // 프레임마다 객체를 새로 만들지 않게 이 객체를 채워서 비교하고, 달라졌을 때만 복사해 알린다
  const sample: SceneStatus = { ...EMPTY_STATUS };
  let myOutfit = look.outfit;
  let myMarkList: { marks: readonly BodyPart[]; show: boolean } = { marks: [], show: true };
  let myMarks: ReadonlySet<BodyPart> = new Set();
  const refreshMyMarks = () => {
    myMarks = visibleBiteParts(myMarkList.marks, myOutfit, myMarkList.show);
  };
  // 원격 주민의 자국은 서버가 동기화하지 않아 이 방에서 본 물림만큼만(옷이 덮은 부위는 뺀 visible)
  const remoteMarks = new Map<string, { parts: Set<BodyPart>; visible: Set<BodyPart> }>();
  let lookSeq = 0;
  let minimapClock = 0;
  let clock = 0;
  let chaseStartedAt = 0;
  let nextWailAt = 0;
  let disposed = false;
  let onTop = true;
  // 마이룸은 초대 전까지 비어 있다. 첫 상태가 오면 서버 값이 된다
  let catHere = !home;
  let now = 0;

  const ground = (p: Vec2) => groundHeight(map, p);
  const showLabels = () => labels.setVisible(onTop && !cutscene && !home?.editor.active);
  /** 씅질이가 보이는 곳. 집 안이나 기둥 앞에 자리를 잡으면 서버 위치와 다르다 */
  const catShown = (): Vec2 => guestSpot?.place ?? catPos;
  // 서버와 같이 잰다: 앉아 있으면 자리에서, 씅질이는 보이는 곳과 서버 위치 가운데 가까운 쪽까지
  let here: Vec2 = pos;
  const distanceTo = (c: Vec2) => Math.hypot(c.x - here.x, c.z - here.z);
  const catGap = () => Math.min(distanceTo(catPos), distanceTo(catShown()));

  const refreshGuestSpot = () => {
    const key = (catHere && handle.state.cat?.spot) || '';
    const spot = home && key ? guestSpotByKey(homeLayout, key) : null;
    // 배치를 다시 받아도 놓인 곳이 같으면 자세를 처음부터 하지 않는다
    if (JSON.stringify(spot) === JSON.stringify(guestSpot)) return;
    guestSpot = spot;
    cat.setGuestSpot(spot);
  };

  const applySelf = (p: PlayerView) => {
    const key = `${p.outfitTop}|${p.outfitBottom}|${p.outfitHat}`;
    if (outfitKey && key !== outfitKey) {
      me.setOutfit({ top: p.outfitTop, bottom: p.outfitBottom, hat: p.outfitHat || null });
    }
    outfitKey = key;
  };

  const playEmote = (p: PlayerView, prev: ResidentSnapshot | undefined) => {
    if (!prev || prev.emoteAt === p.emoteAt || !p.emote) return;
    const def = EMOTES.find((e) => e.id === p.emote);
    if (!def) return;
    labels.say(p.id, def.glyph, 'emote');
    // 원격 주민의 동작은 AvatarManager가 emoteAt을 보고 직접 튼다
    if (p.id === selfId && def.clip) {
      me.play(def.clip);
      showMe(SHOW_ME_MS);
    }
  };

  const refreshRemoteMarks = (id: string) => {
    const e = remoteMarks.get(id);
    const p = players.get(id);
    if (!e || !p) return;
    const outfit = { top: p.outfitTop, bottom: p.outfitBottom, hat: p.outfitHat || null };
    e.visible = visibleBiteParts(e.parts, outfit, true);
  };

  const upsertPlayer = (p: PlayerView) => {
    const prev = players.get(p.id);
    playEmote(p, prev);
    if (prev) Object.assign(prev, p);
    else players.set(p.id, toSnapshot(p));
    const badge = p.id !== selfId && p.chased ? '이장님에게 쫓기는 중!' : null;
    labels.upsert(p.id, { nickname: p.nickname, level: p.level, badge });
    if (p.id === selfId) applySelf(p);
    if (remoteMarks.has(p.id)) refreshRemoteMarks(p.id);
  };

  const onBite = (id: string, part: BodyPart) => {
    if (catGap() <= SOUND_NEAR_M || id === selfId) hiss();
    if (id === selfId) {
      me.play('bitten');
      return;
    }
    avatars.get(id)?.play('bitten');
    const e = remoteMarks.get(id) ?? { parts: new Set<BodyPart>(), visible: new Set<BodyPart>() };
    e.parts.add(part);
    remoteMarks.set(id, e);
    refreshRemoteMarks(id);
  };

  // 성별이 바뀌면 캐릭터를 새로 만든다(옷만이면 지오메트리만 다시 굽는다)
  const applyLook = async (next: SandboxLook) => {
    myOutfit = next.outfit;
    refreshMyMarks();
    const key = `${next.outfit.top}|${next.outfit.bottom}|${next.outfit.hat ?? ''}`;
    if (next.gender === me.gender) {
      lookSeq++;
      if (key !== outfitKey) me.setOutfit(next.outfit);
      outfitKey = key;
      return;
    }
    const seq = ++lookSeq;
    const view = await createResidentView(next.gender, next.outfit);
    if (disposed || seq !== lookSeq) {
      view.dispose();
      return;
    }
    // 씅질이가 안겨 있으면 옛 몸과 함께 해제되지 않게 먼저 떼어 둔다
    cat.attachTo(null);
    scene.remove(me.root);
    me.dispose();
    me = view;
    scene.add(me.root);
    outfitKey = key;
  };

  // ---- 장식 등장·포털·반전 연출 ----
  const decoTracker = createDecorationTracker();
  const decoAppear = createDecorationAppear();
  const pendingDecos: string[] = [];
  const cloneGate = cloneGateOf(map, handle.kind);
  let eventOpen = xmasOpen();
  let portals = openPortals(map, handle.kind, handle.state.revealed, eventOpen);
  const refreshPortals = () => {
    portals = openPortals(map, handle.kind, handle.state.revealed, eventOpen);
    mapView.setOpenPortals(portals);
  };
  let cutscene: {
    run: RevealCutscene;
    apt: Landmark;
    resolve(): void;
  } | null = null;
  let revealPromise: Promise<void> | null = null;

  /**
   * 미뤄 둔 새 장식을 등장시킨다(샌드박스가 맨 위이고 연출 중이 아닐 때만).
   * 10판째 장식은 반전과 같이 오므로 연출을 부른 순간(아파트를 받는 동안)부터 미룬다
   */
  const flushDecorations = () => {
    if (!onTop || revealPromise || pendingDecos.length === 0) return;
    decoAppear.play();
    hooks.decorationsShown(pendingDecos.splice(0));
  };

  const endCutscene = () => {
    const c = cutscene;
    if (!c) return;
    cutscene = null;
    c.run.finish();
    c.apt.dispose();
    showLabels();
    hooks.revealPhase(null, false);
    c.resolve();
    flushDecorations();
  };

  const playReveal = (): Promise<void> => {
    if (revealPromise) return revealPromise;
    const run = async () => {
      const apt = await buildApartment(engine);
      // 1인칭이었으면 몸 밖으로 다 나온 카메라를 이어받는다
      while (eyes.active && !disposed) await new Promise((resolve) => setTimeout(resolve, 50));
      if (disposed) {
        apt.dispose();
        return;
      }
      scene.add(apt.root);
      const from = {
        pos: camera.position.clone(),
        look: new Vector3(focus.x, focus.y + rig.height, focus.z),
      };
      labels.setVisible(false);
      await new Promise<void>((resolve) => {
        cutscene = {
          apt,
          resolve,
          run: createRevealCutscene({
            camera,
            apt: apt.root,
            aptHeight: apt.height,
            fog: mapView.fog,
            from,
            onPhase: (phase, canSkip) => hooks.revealPhase(phase, canSkip),
          }),
        };
      });
    };
    revealPromise = run().finally(() => {
      revealPromise = null;
      flushDecorations();
    });
    return revealPromise;
  };

  outfitKey = `${look.outfit.top}|${look.outfit.bottom}|${look.outfit.hat ?? ''}`;
  const offs: (() => void)[] = [
    handle.on('self', (id) => {
      selfId = id;
      snapPending = true;
      const p = handle.state.players.get(id);
      if (p) applySelf(p);
    }),
    handle.on('playerAdd', upsertPlayer),
    handle.on('playerChange', upsertPlayer),
    handle.on('playerRemove', (id) => {
      players.delete(id);
      groundPlaces.delete(id);
      remoteMarks.delete(id);
      labels.remove(id);
    }),
    handle.on('decorations', (ids) => {
      const added = decoTracker.update(ids);
      mapView.setDecorations(ids);
      for (const id of added) {
        const obj = mapView.decoration(id);
        if (obj) decoAppear.hold(obj);
        pendingDecos.push(id);
      }
      flushDecorations();
    }),
    handle.on('revealed', refreshPortals),
    handle.on('residents', (residents) => mapView.setResidents(residents)),
    handle.on('catHere', (here) => {
      catHere = here;
      cat.root.visible = here;
      refreshGuestSpot();
      if (here) {
        cat.resetPose();
        const at = handle.state.cat;
        if (at) Object.assign(catPos, { x: at.x, z: at.z });
        return;
      }
      cat.attachTo(null);
      // 다시 초대하면 떠날 때 있던 가구 높이가 아니라 새 자리의 높이에서 시작한다
      if (home) home.hop = createPerchHop();
    }),
    handle.on('cat', refreshGuestSpot),
    handle.onEvent('position', (p) => {
      pos.x = p.x;
      pos.z = p.z;
      ry = p.ry;
      stopGlide(glide);
    }),
    handle.onEvent('jump', (m) => avatars.jump(m.from, INTERPOLATION_DELAY_MS)),
    handle.onEvent('phrase', (m) => {
      const phrase = PRESET_PHRASES.find((x) => x.id === m.id);
      if (phrase) labels.say(m.from, phrase.text, 'phrase');
    }),
    handle.onEvent('chat', (m) => labels.say(m.from, m.text, 'chat')),
    handle.onEvent('catEvent', (e) => {
      if (e.type === 'meow') {
        if (onTop && catHere) meow('welcome', catShown());
      } else if (e.type === 'bite') onBite(e.playerId, e.part);
    }),
    handle.onEvent('interactResult', (r) => {
      const clip = r.ok ? INTERACTION_CLIPS[r.interaction] : null;
      if (clip) me.play(clip);
      if (r.ok || r.reason === 'bitten' || r.reason === 'hissed') showMe(SHOW_ME_MS);
      // 물리거나 하악질을 당한 것도 만지려고 손을 뻗은 것이다
      if (r.ok || r.reason === 'bitten' || r.reason === 'hissed') facingCat = true;
    }),
    cat.onStateChange((state) => {
      if (state === 'demand') meow('demand', catShown());
      else if (state === 'chase') {
        chaseStartedAt = clock;
        nextWailAt = clock;
      } else if (state === 'purr' && catGap() <= SOUND_NEAR_M) purr(2000);
      else if (state === 'hiss' && catGap() <= SOUND_NEAR_M) hiss();
    }),
  ];

  offs.push(
    input.on('use', () => {
      if (!disposed && hooks.isActive() && !home?.editor.active) hooks.pressAction();
    }),
    input.on('jump', () => {
      if (hooks.isActive()) hooks.pressJump();
    }),
    input.on('throw', () => {
      if (hooks.isActive()) hooks.pressThrow();
    }),
    input.on('roll', () => {
      if (hooks.isActive()) hooks.pressRoll();
    }),
    input.on('view', () => {
      if (hooks.isActive()) hooks.toggleView();
    }),
    input.on('minimap', () => {
      if (hooks.isActive()) hooks.toggleMinimap();
    }),
  );

  const labelPosition = (id: string, out: Vector3, lie: LabelLie): boolean => {
    if (id === selfId) {
      if (eyes.inside) return false;
      myMotion.labelAt(RESIDENT_LABEL_HEIGHT, out, lie);
      out.y += myJump.height;
      return true;
    }
    return avatars.labelPosition(id, out, lie);
  };

  // 프레임마다 클로저를 새로 만들지 않게 밖에 둔다
  const syncRemoteMarks = (e: { visible: Set<BodyPart> }, id: string) => {
    const view = avatars.get(id);
    if (view) marks.sync(view, e.visible);
  };

  /** 앉거나 얼거나 무언가를 하는 내 모습은 밖에서 봐야 알 수 있다. 끝나면 다시 1인칭이 된다 */
  const canLook = (self: PlayerView | undefined, seated: boolean) => {
    if (self?.treat) showMe(AFTER_TREAT_MS);
    return (
      self !== undefined &&
      !seated &&
      !self.exclusive &&
      !self.treat &&
      restOf(selfId) === null &&
      !snow?.frozen &&
      !snow?.rolling &&
      !snow?.decorating &&
      !hooks.isPatting() &&
      !revealPromise &&
      !home?.editor.active &&
      now >= showMeUntil
    );
  };

  /** 바뀐 칸이 있을 때만 새 상태 객체를 만들어 알린다 */
  const reportStatus = (next: SceneStatus) => {
    if (sameStatus(status, next)) return;
    status = { ...next };
    hooks.setStatus(status);
  };

  /** 씅질이를 무릎·배에 올린 주민의 자세(나와 원격 주민이 같은 서버 상태를 본다) */
  const restOf = (id: string | null) => {
    const info = handle.state.cat;
    return info && id !== null && info.targetId === id ? restKindOf(info.state) : null;
  };

  const sampleRemote = (snap: ResidentSnapshot, id: string) => {
    if (id === selfId) return;
    const p = handle.sample(id, now);
    if (!p) return;
    snap.x = p.x;
    snap.z = p.z;
    snap.ry = p.ry;
    snap.rest = restOf(id);
    snap.pushing = (handle.state.players.get(id)?.roll ?? 0) > 0;
    const seat = handle.state.players.get(id)?.seat;
    snap.place = seat === GROUND_SEAT ? groundPlace(id, snap) : placeOf(seat, snap.rest);
    remote.push(snap);
  };

  const seesCat = () => catSight.sees(cat.bodyPoints(), mapView.solids());
  /** 씅질이 메뉴를 열 수 있는지. idle = 버튼을 띄울 수 있는 때, mine = 내가 데리고 있다 */
  const sampleCanCall = (dt: number, idle: boolean, mine: boolean): boolean => {
    catClock += dt;
    if (!idle) {
      catClock = CAT_CHECK_MS;
      return false;
    }
    if (catClock < CAT_CHECK_MS) return sample.canCallCat;
    const elapsed = catClock;
    catClock = 0;
    return catPresence.update(elapsed, mine, catGap(), seesCat);
  };

  const snowmanFloat = (id: string) => snow?.floatOf(id) ?? null;
  /** 가까운 장소·자리·스위치를 찾아 버튼을 띄운다. idle = 버튼을 띄울 수 있는 때, free = 가구를 쓸 수 있는 때 */
  const sampleFloats = (dt: number, idle: boolean, free: boolean, canSit: boolean) => {
    floatClock += dt;
    let next = floats;
    if (!idle) {
      next = NO_FLOATS;
      things = [];
      floatClock = FLOAT_CHECK_MS;
    } else if (floatClock >= FLOAT_CHECK_MS) {
      floatClock = 0;
      takenSeats.clear();
      handle.state.players.forEach((p, id) => {
        if (id !== selfId && p.seat) takenSeats.add(p.seat);
      });
      if (home && catHere)
        for (const key of seatsBlockedByCat(homeLayout, catPos)) takenSeats.add(key);
      things = free
        ? floatsNear(canSit ? seats : [], homeLayout, pos, takenSeats, lightsOff, things)
        : [];
      next = [...placesNear(map, sample, snowmanFloat), ...things];
    }
    if (next === floats) return;
    const same = sameFloats(floats, next);
    floats = next;
    floatLayer.set(floats);
    if (!same) hooks.setFloats(floats);
  };

  const kickDust = (view: ResidentView | undefined, at: Vec2) => {
    if (view?.running && view.root.visible && !view.airborne && distanceTo(at) <= RUN_DUST_NEAR_M)
      dust.burst(at.x, ground(at) + 0.05, at.z, 2, 0.9, 0.045);
  };
  const updateRunDust = (dt: number) => {
    runDustClock += dt;
    if (runDustClock < RUN_DUST_MS) return;
    runDustClock = 0;
    kickDust(me, pos);
    for (const snap of remote) kickDust(avatars.get(snap.id), snap);
  };

  const addSwingRider = (p: PlayerView, id: string) => {
    const seat = id === selfId ? handle.mySeat : p.seat;
    if (swingKeys.includes(seat)) ridersNow.add(seat);
  };
  const ridersChanged = () => {
    if (ridersNow.size !== swingRiders.size) return true;
    for (const key of ridersNow) if (!swingRiders.has(key)) return true;
    return false;
  };

  /** 그네를 흔들고, 탄 주민의 자리를 지금 앉는 면에 맞춘다 */
  const updateSwings = (dt: number) => {
    if (swingKeys.length > 0) {
      ridersNow.clear();
      handle.state.players.forEach(addSwingRider);
      if (ridersChanged()) {
        [swingRiders, ridersNow] = [ridersNow, swingRiders];
        mapView.setSwingRiders(swingRiders);
      }
    }
    mapView.update(dt);
    for (const key of swingKeys) {
      const place = placeOf(key);
      if (place && mapView.swingSeat(key, swingPose)) followSwing(place, swingPose);
    }
  };

  const tick = (dt: number) => {
    now = performance.now();
    clock += dt;
    const self = selfId ? handle.state.players.get(selfId) : undefined;
    if (snapPending && self) {
      pos.x = self.x;
      pos.z = self.z;
      ry = self.ry;
      snapPending = false;
      stopGlide(glide);
      focus.x = pos.x;
      focus.y = ground(pos);
      focus.z = pos.z;
      if (arriving && isPortalArrival(map, self)) rig.yaw = ry + Math.PI;
      arriving = false;
      rig.snap(focus);
    }
    const chased = self?.chased ?? false;
    updateSwings(dt);
    // 안기·산책이 시작되면 서버가 일으킨 것이 오기 전이라도 선다
    const mySeat = handle.mySeat;
    let place: SeatPlace | null;
    if (selfId && mySeat === GROUND_SEAT) {
      stand.x = pos.x;
      stand.z = pos.z;
      stand.ry = ry;
      place = groundPlace(selfId, stand);
    } else place = placeOf(mySeat, restOf(selfId));
    if (self?.exclusive) place = null;

    // 내 이동: 입력 → 카메라 기준 방향 → 충돌(벽 따라 미끄러짐)
    const delta = input.cameraDelta;
    const zoomFactor = input.zoom;
    looking = hooks.isFirstPerson() && canLook(self, place !== null);
    const lookPitch = looking ? delta.pitch + aimPitch : 0;
    aimPitch = 0;
    if (looking) delta.pitch = 0;
    if (hooks.isActive() && !cutscene && !home?.editor.active && !snow?.frozen) {
      // 입력(카메라 기준) → 월드 방향. followCamera.cameraRelativeMove와 같은 식(객체를 만들지 않게 풀어 씀)
      const move = input.move;
      if (place && (move.x !== 0 || move.z !== 0)) {
        place = null;
        handle.send('seat', { seat: null });
      }
      const c = Math.cos(rig.yaw);
      const sn = Math.sin(rig.yaw);
      dir.x = move.x * c + move.z * sn;
      dir.z = -move.x * sn + move.z * c;
      // 숨긴 탭에서 돌아온 첫 프레임은 dt가 0이다. 숨기기 전의 미끄러짐을 잇지 않는다
      // 앉겠다고 한 뒤 뛰던 힘이나 얼음에 밀려가면 걸은 것이 되어 앉기가 취소된다
      const settling = handle.sittingDown && move.x === 0 && move.z === 0;
      if (place || dt === 0 || settling) stopGlide(glide);
      const ice = onIce(map, pos);
      // 씅질이는 걷는 속도로 따라오고, 겨눌 때는 옆걸음이다. 마이룸은 달리기에 좁다
      input.allowRun(
        !home && !chased && !snow?.rolling && !snow?.aiming && (self?.exclusive ?? '') === '',
      );
      run = Math.min(1, Math.max(0, run + ((input.run ? 1 : -1) * dt) / RUN_BLEND_MS));
      const rolling = snow?.rolling ?? false;
      const walk = walkSpeed(chased, rolling, ice);
      const maxSpeed = walk + (walkSpeed(chased, rolling, ice, true) - walk) * run;
      if (myJump.airborne) glideInAir(glide, dir, maxSpeed, dt, step);
      else stepGlide(glide, dir, maxSpeed, ice, dt, step);
      moveBody(walkMap, pos, step, next);
      snow?.block(pos, next, stands);
      bumpGlide(glide, step, next.x - pos.x, next.z - pos.z);
      const moved = Math.hypot(next.x - pos.x, next.z - pos.z);
      const walking = moved > 1e-4 && (dir.x !== 0 || dir.z !== 0);
      const turn = 1 - Math.exp(-dt / TURN_TAU_MS);
      const facing = snow?.facing ?? null;
      const wasPatting = patting;
      patting = hooks.isPatting();
      if (patting && !wasPatting) facingCat = true;
      if (place) facingCat = false;
      if (place || walking || facing !== null) facingFire = false;
      // 걸으면 몸짓이 끊기니 밖에서 볼 까닭도 없다
      if (walking) showMeUntil = 0;
      if (looking) {
        facingCat = false;
        facingFire = false;
        const ahead = rig.yaw + delta.yaw + Math.PI;
        ry = eyes.settled ? wrapAngle(ahead) : turnToward(ry, ahead, turn);
      } else if (facing !== null) {
        facingCat = false;
        ry = facing;
      } else if (walking) {
        facingCat = false;
        ry = turnToward(ry, Math.atan2(dir.x, dir.z), turn);
      } else if (facingFire && map.treats) {
        const yaw = yawToward(pos, map.treats.fire);
        if (yaw !== null) ry = turnToward(ry, yaw, turn);
        if (yaw === null || Math.abs(wrapAngle(yaw - ry)) < 0.02) facingFire = false;
      } else if (facingCat) {
        const yaw = yawToward(pos, catShown());
        if (yaw !== null) ry = turnToward(ry, yaw, turn);
        if (yaw === null || Math.abs(wrapAngle(yaw - ry)) < 0.02) facingCat = false;
      }
      if (dt > 0) speed += (moved / (dt / 1000) - speed) * (1 - Math.exp(-dt / SPEED_TAU_MS));
      pos.x = next.x;
      pos.z = next.z;
    } else {
      speed = 0;
      run = 0;
      input.allowRun(false);
      stopGlide(glide);
    }
    stand.x = pos.x;
    stand.y = ground(pos);
    stand.z = pos.z;
    stand.ry = ry;
    myMotion.update(place, stand, dt, me.lying);
    // 누른 채 앉았으면 닿자마자 다시 뛰지 않는다
    const landed = myJump.update(dt, !place && sample.jump === 'hop');
    if (landed === 'again') handle.send('jump', undefined);
    if (landed && !place) {
      land(stand);
      landThud();
    }
    me.setJump(myJump);
    dust.update(dt);
    const { at } = myMotion;
    if (place) me.setLocomotion(0, place.activity);
    else
      me.setLocomotion(
        speed,
        restOf(selfId) ?? (snow?.rolling ? 'hold' : exclusiveOf(self?.exclusive)),
        onIce(map, pos),
      );
    here = place?.still ?? pos;
    me.root.position.set(at.x, at.y + myJump.height, at.z);
    me.root.rotation.set(at.tilt, at.ry, 0);
    myShadow.position.set(at.x, myMotion.shadowY + 0.01, at.z);
    me.update(dt);
    pose.x = pos.x;
    pose.z = pos.z;
    pose.ry = ry;
    // 앉아 있는 동안 move를 보내면 서버가 일으킨다. 눈사람이 된 동안에는 서버가 받지 않는다
    if (!place && !snow?.frozen) handle.setLocalPose(pose, now);
    setListener(here);

    Object.assign(focus, myMotion.focus);
    // 반전 연출 동안은 줌도 멈춘다(연출이 카메라를 쥔다)
    zoom.update(cutscene || looking ? 1 : zoomFactor, dt);
    rig.height = zoom.height;
    rig.distance = Math.min(zoom.distance, maxDistance);
    // 반전 연출 동안은 연출이 카메라를 쥔다
    if (cutscene) {
      if (cutscene.run.update(dt)) endCutscene();
    } else {
      const viewYaw = snow?.viewYaw ?? null;
      if (viewYaw !== null)
        rig.yaw = turnToward(rig.yaw, viewYaw, 1 - Math.exp(-dt / VIEW_TURN_TAU_MS));
      rig.update(focus, dt, delta);
      eyes.update(dt, looking, me.root.position, rig.yaw, lookPitch);
      home?.editor.updateCamera(dt);
    }
    me.showBody(!eyes.inside);
    // 눈으로 볼 때는 앞을 가린 것이 비쳐 보이면 안 된다
    mapView.fader.update(dt, cutscene || eyes.active ? null : camera.position, focus);

    // 원격 주민: 100ms 전 보간 위치
    remote.length = 0;
    players.forEach(sampleRemote);
    avatars.sync(remote);
    avatars.update(dt, camera);
    updateRunDust(dt);
    if (snow) {
      snowSelf.id = selfId;
      snowSelf.view = me;
      snowSelf.pose = pose;
      snowSelf.chased = chased;
      snowSelf.ahead = wrapAngle(rig.yaw + Math.PI);
      snowSelf.look = looking && eyes.settled ? eyes : null;
      snowSelf.hidden = eyes.inside;
      snowSelf.busy = place !== null || (self?.exclusive ?? '') !== '' || cutscene !== null;
      snow.update(dt, now, snowSelf, remote, engine.quality);
      snow.updateTag(engine.size, onTop && !cutscene);
    }

    treats?.update(dt, selfId);

    // 씅질이
    const info = catHere ? handle.state.cat : undefined;
    const cp = handle.sampleCat(now);
    if (info && cp) {
      catPos.x = cp.x;
      catPos.z = cp.z;
      const catY = home ? home.hop(perchHeight(homeLayout, catPos), dt) : ground(catPos);
      cat.setPose(catPos, catY, cp.ry);
      cat.setState(info.state);
      const spot = info.state === 'held' ? 'held' : restKindOf(info.state);
      const target =
        spot && info.targetId
          ? info.targetId === selfId
            ? me
            : avatars.get(info.targetId)
          : undefined;
      // 앉거나 누운 주민이 일어나면 서버 상태가 바뀌기 전이라도 바로 내려온다
      cat.attachTo(
        target && spot && (spot === 'held' || target.resting) ? target.anchor(spot) : null,
      );
      if (info.state === 'chase' && clock >= nextWailAt) {
        meow('wail', catShown());
        nextWailAt = clock + wailIntervalMs(clock - chaseStartedAt, Math.random);
      }
    }
    cat.update(dt);
    decoAppear.update(dt);
    labels.update(labelPosition, now, undefined, selfId);
    floatLayer.update(engine.size);

    // 자국 데칼(같은 목록이면 아무것도 하지 않는다)
    marks.sync(me, eyes.inside ? NO_MARKS : myMarks);
    remoteMarks.forEach(syncRemoteMarks);

    sample.entrance = entranceNear(map, pos);
    sample.cloneGate =
      cloneGate !== null && Math.hypot(cloneGate.x - pos.x, cloneGate.z - pos.z) <= ENTRANCE_RADIUS;
    sample.statue = statueNear(map, pos);
    if (eventOpen !== xmasOpen()) {
      eventOpen = !eventOpen;
      refreshPortals();
    }
    sample.portal = portalNear(map, pos, portals);
    sample.house = houseNear(map, pos);
    const catAround = info !== undefined && cp !== null;
    sample.nearCat = catAround && catInReach(catGap(), sample.nearCat);
    sample.demandedMe = info?.state === 'demand' && selfId !== null && info.targetId === selfId;
    sample.chased = chased;
    sample.exclusive = exclusiveOf(self?.exclusive);
    sample.mood = info?.mood ?? 'normal';
    sample.seated = place !== null || restOf(selfId) !== null;
    sample.frozen = snow?.frozen ?? false;
    sample.snowman = snow?.snowman ?? null;
    // 눈덩이를 굴리는 동안에는 서버가 간식을 주지 않는다
    sample.treatSpot = map.treats && !snow?.rolling ? treatNear(map.treats, here) : null;
    const treat = (self?.treat ?? '') as '' | TreatKind;
    if (treat === 'marshmallow' && sample.treat !== treat) facingFire = true;
    sample.treat = treat;
    const idle = !patting && !cutscene && !sample.frozen && !home?.editor.active;
    sample.canCallCat = sampleCanCall(
      dt,
      // 쫓기는 동안에는 메뉴 대신 북어만 받으신다
      catAround && idle && !chased,
      sample.exclusive !== '' || restOf(selfId) !== null,
    );
    sample.canSit =
      self !== undefined &&
      idle &&
      place === null &&
      restOf(selfId) === null &&
      sample.exclusive === '' &&
      !chased &&
      // 앉으면 굴리던 눈덩이가 사라진다
      !snow?.rolling &&
      treat !== 'marshmallow';
    sample.jump = jumpUse({
      still: self === undefined || !idle,
      seated: sample.seated,
      cannotHop: sample.exclusive !== '' || !!snow?.rolling || treat === 'marshmallow',
    });
    reportStatus(sample);
    sampleFloats(
      dt,
      idle,
      // 의자의 "앉기"가 불 쪽으로 뻗은 마시멜로를 가린다
      place === null && treat !== 'marshmallow',
      !chased && sample.exclusive === '',
    );

    minimapClock += dt;
    if (minimapClock >= MINIMAP_INTERVAL_MS) {
      minimapClock = 0;
      minimapOthers.length = 0;
      for (const r of remote) minimapOthers.push(r);
      minimapFrame.cat = info && cp ? catPos : null;
      if (!home) hooks.drawMinimap(minimapFrame);
    }
  };

  // 첫 프레임부터 서버가 세운 자리에 그린다. 그 전에 방이 닫히면 기다리지 않는다
  if (handle.status !== 'closed')
    await new Promise<void>((resolve) => {
      offs.push(
        handle.on('playerAdd', (p) => {
          if (p.id === selfId) resolve();
        }),
        handle.onStatus((s) => {
          if (s === 'closed') resolve();
        }),
      );
    });
  await engine.prepare(scene, camera);
  const leaveView = stage.pushView(scene, camera);
  const offDebug = import.meta.env.DEV
    ? exposeForE2e(
        () => !snapPending,
        pose,
        minimapFrame,
        handle,
        zoom,
        cat,
        mapView.fader,
        () => floats,
        mapView.root,
        () =>
          home
            ? {
                layout: homeLayout,
                catHere,
                style: homeStyle,
                lightsOff: [...lightsOff],
              }
            : null,
      )
    : null;
  offs.push(stage.onFrame(tick));
  cat.root.visible = catHere;
  mapView.setOpenPortals(portals);
  mapView.setDecorations([...handle.state.decorations]);

  return {
    throwSnow: () => snow?.throwSnow(),
    jump() {
      if (sample.jump === 'stand') handle.send('seat', { seat: null });
      else if (sample.jump === 'hop' && myJump.press()) handle.send('jump', undefined);
    },
    capture: () => engine.capture(),
    aimSnow: (drag) => snow?.aimSnow(drag),
    endAim: (fire) => snow?.endAim(fire),
    turnAim(dx, dy) {
      if (!looking) return;
      const turn = dragToCameraDelta(dx * AIM_TURN, dy * AIM_TURN, engine.size.height);
      rig.yaw += turn.yaw;
      aimPitch += turn.pitch;
    },
    previewSnowman: (id, look) => snow?.previewSnowman(id, look),
    setOnTop(next) {
      onTop = next;
      // 씬이 멈춘 동안 미니게임의 조이스틱에는 달리기가 없다
      if (!next) input.allowRun(false);
      // 미니게임이 같은 줌 값을 이어 쓰게 덮이기 전에 저장해 둔다
      if (!next) zoom.flush();
      showLabels();
      flushDecorations();
    },
    playReveal,
    skipReveal() {
      cutscene?.run.skip();
    },
    setLook(next) {
      void applyLook(next);
    },
    setMyMarks(list, show) {
      myMarkList = { marks: list, show };
      refreshMyMarks();
    },
    setHomeLayout(layout) {
      if (!home) return;
      homeLayout = layout;
      seats = homeSeats(layout);
      places.clear();
      sitUps.clear();
      refreshGuestSpot();
      home.maps.setLayout(layout);
      home.view.setLayout(layout);
    },
    setHomeStyle(style) {
      homeStyle = style;
      home?.view.setStyle(style);
    },
    setLightsOff(ids) {
      if (!home) return;
      lightsOff = new Set(ids);
      home.view.setLightsOff(lightsOff);
      setMood(scene, loadedHome.roomMood(lightsOff.has(ROOM_LIGHT_ID)));
    },
    setHomeEdit(editing, selectedId) {
      home?.editor.set(editing, selectedId);
      showLabels();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      input.allowRun(false);
      for (const off of offs) off();
      offDebug?.();
      home?.editor.dispose();
      zoom.flush();
      endCutscene();
      hooks.setStatus(EMPTY_STATUS);
      hooks.setFloats(NO_FLOATS);
      labels.dispose();
      avatars.dispose();
      me.dispose();
      cat.dispose();
      snow?.dispose();
      dust.dispose();
      treats?.dispose();
      marks.dispose();
      mapView.dispose();
      leaveView();
    },
  };
}

interface SandboxProbe {
  x: number;
  z: number;
  ry: number;
  /** spot = 자리를 잡은 가구 자리(GuestSpot.key), 아니면 '' */
  cat: (Vec2 & { state: string; clip: string; spot: string }) | null;
  /** 서버가 아는 내 자리(SeatSpot.key) */
  seat: string | null;
  floats: readonly FloatSpot[];
  /** 핀치·휠로 고른 카메라 거리 */
  cameraDistance: number;
  /** 지금 반투명한 소품 수 */
  ghosts: number;
  /** 보이는 문패 수. null = 집을 분양하지 않는 맵·채널 */
  housePlates: number | null;
  /** 마이룸에 보이는 것 */
  home: {
    layout: readonly PlacedFurniture[];
    catHere: boolean;
    style: HomeStyle | null;
    lightsOff: readonly string[];
  } | null;
}

const serverSeat = (handle: RoomHandle): string | null =>
  handle.state.players.get(handle.sessionId)?.seat || null;

const shownPlates = (mapRoot: Object3D): number | null =>
  mapRoot
    .getObjectByName('HousePlates')
    ?.getObjectsByProperty('name', 'HousePlate')
    .filter((o) => o.visible).length ?? null;

// e2e가 내 위치(미니게임 왕복 뒤 같은 자리)·씅질이 위치를 볼 수 있게 개발 서버에서만 연다
function exposeForE2e(
  /** 서버가 준 자리에 섰다. 그 전의 pose는 아직 뜻이 없다 */
  placed: () => boolean,
  pose: { x: number; z: number; ry: number },
  frame: { cat: Vec2 | null },
  handle: RoomHandle,
  zoom: { readonly distance: number },
  cat: { readonly clip: string },
  fader: { readonly ghostCount: number },
  floats: () => readonly FloatSpot[],
  mapRoot: Object3D,
  home: () => SandboxProbe['home'],
): () => void {
  const w = window as Window & { __psvSandbox?: () => SandboxProbe };
  const read = (): SandboxProbe => ({
    ...pose,
    cat:
      frame.cat && handle.state.cat
        ? {
            x: frame.cat.x,
            z: frame.cat.z,
            state: handle.state.cat.state,
            clip: cat.clip,
            spot: handle.state.cat.spot ?? '',
          }
        : null,
    seat: serverSeat(handle),
    floats: floats(),
    cameraDistance: zoom.distance,
    ghosts: fader.ghostCount,
    housePlates: shownPlates(mapRoot),
    home: home(),
  });
  const get = () => (placed() ? read : undefined);
  Object.defineProperty(w, '__psvSandbox', { configurable: true, get });
  return () => {
    if (Object.getOwnPropertyDescriptor(w, '__psvSandbox')?.get === get) delete w.__psvSandbox;
  };
}
