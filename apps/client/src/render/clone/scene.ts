import { cloneBowlNear } from '@psv/game-core';
import {
  CLONE_MAP_IDS,
  CLONE_MAPS,
  CLONE_TUNING,
  type CloneAct,
  type CloneAction,
  type CloneCatView,
  type CloneInput,
  type Vec2,
} from '@psv/shared';
import { PerspectiveCamera, Scene } from 'three';
import { coinChime, crunch, hiss, landThud, meow, setListener, snowThrow } from '@/audio/audio';
import { INTERPOLATION_DELAY_MS } from '@/net/interpolation';
import { loadGltf } from '../assets';
import { cameraRelativeMove, createCameraZoom } from '../followCamera';
import { setMood } from '../pipeline';
import { residentUrl } from '../sandbox/avatars';
import { CAT_URL } from '../sandbox/catView';
import { buildMap, propsUrl } from '../sandbox/mapBuilder';
import { getStage } from '../stage';
import { createBowlMarks } from './bowlMarks';
import { CAT_LOOK_HEIGHT, createCloneViewer, nextWatched, screenWay } from './camera';
import { createCloneCats } from './cats';
import { createClonePredictor, createTickClock, type ClonePredictor } from './predict';
import type { CloneHudStatus, CreateCloneScene, PreloadCloneScene } from './types';

const { room, clones, move } = CLONE_TUNING;
// 엄지의 고운 떨림마다 입력을 다시 보내지 않는다. 걷는 방향의 눈금(64)보다 충분히 곱다
const INPUT_NOTCH = (Math.PI * 2) / 256;
/** 홀로그램이 꺼지는 동작. 시간이 정해져 있어 늦추지 않고, 구경하던 씅질이면 다 꺼질 때까지 본다 */
const VANISHING: ReadonlySet<CloneAction> = new Set(['hiss', 'fade', 'reveal']);
const MAX_FRAME_LAG_MS = 40;
const CRUNCH_MS = 700;
// 북어는 바삭하게(마시멜로 굽기 정도 0~100)
const CRUNCH_LEVEL = 45;
const NO_STATUS: CloneHudStatus = { canAct: false, bowl: null, camera: { kind: 'free' } };

export const preloadCloneScene: PreloadCloneScene = async () => {
  const props = CLONE_MAP_IDS.map((id) => propsUrl(CLONE_MAPS[id]));
  await Promise.all([
    getStage(),
    ...[...props, CAT_URL, residentUrl('male'), residentUrl('female')].map(loadGltf),
  ]).catch(() => undefined);
};

/** 화면에 나오는 씅질이 한 마리. 내 것인지는 자리를 어디서 얻는지에만 쓰인다 */
interface Shown extends CloneCatView {
  /** 상태에 온 가장 최근 동작과 온 때 */
  next: CloneAction;
  nextAt: number;
  crunchIn: number;
}

/**
 * 한 판의 장면. 내 씅질이는 예측한 자리에, 나머지는 모두 100ms 전 보간 자리에 같은 방법으로 그린다.
 * 어느 것이 내 씅질이인지는 카메라가 따라가는 것으로만 안다
 */
export const createCloneScene: CreateCloneScene = async (handle, hooks) => {
  const mapId = handle.state.map;
  if (!mapId) throw new Error('판이 시작하지 않아 맵이 없다');
  const map = CLONE_MAPS[mapId];
  const stage = await getStage();
  const { engine, input } = stage;
  const loads = await Promise.allSettled([
    buildMap(engine, map),
    createCloneCats(room.maxPlayers + clones.count),
  ] as const);
  const [mapLoad, catsLoad] = loads;
  if (mapLoad.status === 'rejected' || catsLoad.status === 'rejected') {
    for (const r of loads) if (r.status === 'fulfilled') r.value.dispose();
    throw loads.find((r) => r.status === 'rejected')?.reason;
  }
  const mapView = mapLoad.value;
  const cats = catsLoad.value;

  const scene = new Scene();
  const camera = new PerspectiveCamera(50, 1, 0.1, 300);
  const marks = createBowlMarks(map);
  scene.add(mapView.root, cats.root, marks.root);
  scene.background = mapView.background;
  scene.fog = mapView.fog;
  setMood(scene, mapView.mood);
  const zoom = createCameraZoom(
    { load: hooks.loadCameraDistance, save: hooks.saveCameraDistance },
    CAT_LOOK_HEIGHT,
  );
  const viewer = createCloneViewer(camera, map, zoom, () => mapView.solids());

  const clock = createTickClock();
  let predictor: ClonePredictor | null = null;
  let patched = true;
  let heardTick = -Infinity;
  let running = false;
  let pendingAct: CloneAct | null = null;
  /** 서버가 알고 있는, 내가 누르고 있는 것. 다시 보내야 하면 null */
  let sent: CloneInput | null = null;
  let sentAt = 0;
  let frameAt = 0;
  let status = NO_STATUS;
  let started = handle.state.tick >= 0;
  let disposed = false;

  const shown = new Map<string, Shown>();
  const list: Shown[] = [];
  const feet = { x: 0, y: 0, z: 0 };
  const still: Vec2 = { x: 0, z: 0 };

  const myCat = () => {
    const self = handle.mine.self;
    return self ? handle.state.cats.get(self.cat) : undefined;
  };
  /** 아직 판에 남아 있다 */
  const alive = () => {
    const { self } = handle.mine;
    return self !== null && !self.out && myCat() !== undefined;
  };
  const playing = () => handle.state.phase === 'playing' && alive();
  const canAct = () =>
    playing() &&
    handle.status === 'connected' &&
    handle.state.tick >= 0 &&
    predictor !== null &&
    predictor.motion.action !== 'stun';

  /**
   * 바뀐 것만 보내되, 미는 동안에는 그대로여도 되풀이한다. 서버는 한동안 소식이 없으면 전파가 끊긴 것으로 보고 세운다.
   * 끊겨 있으면 보낸 것으로 치지 않아 다시 붙은 뒤 저절로 나간다
   */
  const send = (next: CloneInput, now: number) => {
    const same = sent && next.x === sent.x && next.z === sent.z && next.run === sent.run;
    const moving = next.x !== 0 || next.z !== 0;
    if (same && !next.act && !(moving && now - sentAt >= move.inputRepeatMs)) return true;
    const seq = handle.sendInput(next);
    sent = seq === null ? null : { ...next, act: null };
    sentAt = now;
    if (seq !== null) predictor?.sent(seq);
    return seq !== null;
  };

  const readInput = (stick: Vec2): CloneInput => {
    const act = canAct() ? pendingAct : null;
    pendingAct = null;
    if (Math.hypot(stick.x, stick.z) === 0) return { x: 0, z: 0, run: false, act };
    const dir = cameraRelativeMove(stick, viewer.yaw);
    const angle = Math.round(Math.atan2(dir.x, dir.z) / INPUT_NOTCH) * INPUT_NOTCH;
    return { x: Math.sin(angle), z: Math.cos(angle), run: running, act };
  };

  const stepMine = (now: number, stick: Vec2) => {
    const cat = myCat();
    const { self, ack } = handle.mine;
    const due = clock.advance(now);
    if (!cat || !self) {
      predictor = null;
      return;
    }
    predictor ??= createClonePredictor(map, cat);
    // ack는 같은 틱의 상태 바로 뒤에 온다. 상태가 온 순간이 아니라 프레임에서 함께 읽는다
    if (patched) {
      const over = handle.state.phase !== 'playing' || self.out;
      const { tick } = handle.state;
      predictor.correct({ cat, tick, ack, eaten: self.eaten.length, over }, clock.alpha);
    }
    for (let n = due; n > 0; n--) {
      const next = readInput(stick);
      const heard = playing() && send(next, now);
      // 끊긴 동안 서버는 멈춘 것으로 본다
      predictor.step(heard ? next : { x: 0, z: 0, run: false, act: null });
    }
  };

  const startAction = (cat: Shown, action: CloneAction) => {
    cat.action = action;
    cat.crunchIn = 0;
    // 냥펀치와 하악질은 사람 곁에서만 난다. 크기로 어느 쪽인지 알 수 없게 늘 같은 크기로 낸다
    if (action === 'punch') snowThrow();
    else if (action === 'hiss') hiss();
    else if (VANISHING.has(action)) landThud();
  };

  const see = (now: number, dt: number) => {
    const me = handle.mine.self?.cat;
    list.length = 0;
    handle.state.cats.forEach(({ x, z, ry, action }, id) => {
      let cat = shown.get(id);
      if (!cat) {
        cat = { id, x, z, ry, action, next: action, nextAt: now, crunchIn: 0 };
        shown.set(id, cat);
      }
      const mine = id === me ? predictor : null;
      if (mine) {
        mine.pose(clock.alpha, dt, cat);
        action = mine.motion.action;
      } else Object.assign(cat, handle.sample(id, now) ?? { x, z, ry });
      if (action !== cat.next) {
        cat.next = action;
        cat.nextAt = now;
      }
      // 자리가 100ms 전이라 몸짓도 그만큼 늦춰야 발이 미끄러지지 않는다
      const due = mine || VANISHING.has(cat.next) || now - cat.nextAt >= INTERPOLATION_DELAY_MS;
      if (due && cat.action !== cat.next) startAction(cat, cat.next);
      if (cat.action === 'eat' && (cat.crunchIn -= dt) <= 0) {
        cat.crunchIn += CRUNCH_MS;
        crunch(CRUNCH_LEVEL, cat);
      }
      list.push(cat);
    });
    for (const id of shown.keys()) if (!handle.state.cats.get(id)) shown.delete(id);
  };

  /** 구경할 수 있는 씅질이. 정체를 모르는 구경꾼은 아무나 */
  const watchable = (): string[] => {
    const known = handle.mine.identities?.players.map((p) => p.cat);
    return (known ?? [...shown.keys()]).filter((id) => {
      const cat = shown.get(id);
      return cat && !VANISHING.has(cat.next);
    });
  };
  const watchNext = () => {
    const { view } = viewer;
    const id = nextWatched(watchable(), view.kind === 'cat' ? view.cat : null);
    const cat = shown.get(id ?? '');
    if (cat) viewer.follow({ kind: 'cat', cat: cat.id }, cat, cat.ry);
    else viewer.free();
  };

  /** 처음에 아직 아무것도 따라가지 않는다 */
  let placed = false;
  const aim = () => {
    const { view } = viewer;
    const mine = shown.get(handle.mine.self?.cat ?? '');
    if (mine && alive()) {
      if (view.kind !== 'me') viewer.follow({ kind: 'me' }, mine, mine.ry);
      placed = true;
    } else if (view.kind === 'me' ? !mine : view.kind === 'cat' && !shown.has(view.cat))
      // 탈락한 씅질이가 다 꺼지면 남은 씅질이에게로
      watchNext();
    else if (!placed && shown.size > 0) {
      placed = true;
      watchNext();
    }
  };
  const target = (): Shown | undefined => {
    const { view } = viewer;
    if (view.kind === 'free') return undefined;
    return shown.get(view.kind === 'me' ? (handle.mine.self?.cat ?? '') : view.cat);
  };

  const report = () => {
    const act = canAct();
    const bowl = act && predictor ? cloneBowlNear(map, predictor.motion) : null;
    if (status.canAct === act && status.bowl === bowl && status.camera === viewer.view) return;
    status = { canAct: act, bowl, camera: viewer.view };
    hooks.setStatus(status);
  };

  const showNoticed = (now: number, from: Vec2) => {
    const noticed = hooks.noticedBowls();
    marks.update(noticed, now, camera.position);
    for (const bowl of noticed) {
      const at = map.bowls[bowl];
      if (at) hooks.drawBowlWay(bowl, screenWay(from, at, viewer.yaw));
    }
  };

  const tick = (dt: number) => {
    // 콜백이 불린 때는 프레임마다 몇 ms씩 흔들린다. 화면이 바뀌는 간격(dt)으로 재야 걸음이 고르다
    frameAt += dt;
    const real = performance.now();
    if (Math.abs(real - frameAt) > MAX_FRAME_LAG_MS) frameAt = real;
    const now = frameAt;
    const active = hooks.isActive() && !document.hidden;
    const delta = input.cameraDelta;
    const zoomFactor = input.zoom;
    const stick = active ? input.move : still;

    stepMine(now, stick);
    patched = false;
    see(now, dt);
    aim();
    const seen = target();
    viewer.update(
      dt,
      seen ?? null,
      stick,
      active ? delta : { yaw: 0, pitch: 0 },
      active ? zoomFactor : 1,
    );
    if (seen) {
      feet.x = seen.x;
      feet.z = seen.z;
    }
    mapView.fader.update(dt, seen ? camera.position : null, feet);
    mapView.update(dt);
    setListener(seen ? feet : camera.position);
    cats.update(list, dt, camera);
    showNoticed(now, seen ? feet : camera.position);

    if (!started && handle.state.tick >= 0) {
      started = true;
      meow('welcome');
    }
    hooks.drawPunchWait(playing() ? (predictor?.punchWait ?? 0) : 0);
    report();
  };

  // 프레임이 멈추므로 손을 뗀 것을 여기서 바로 알린다
  const onHidden = () => {
    pendingAct = null;
    if (document.hidden && playing()) send({ x: 0, z: 0, run: false, act: null }, frameAt);
  };

  const offs = [
    handle.onPatch(() => {
      patched = true;
      // 명단만 바뀌어도 온다
      if (handle.state.tick === heardTick) return;
      heardTick = handle.state.tick;
      clock.heard(heardTick, performance.now());
    }),
    handle.onStatus(() => {
      sent = null;
      pendingAct = null;
    }),
    handle.onEvent('reveal', (r) => cats.reveal(r)),
    handle.onEvent('bugeo', () => coinChime()),
    handle.onEvent('result', (r) => {
      if (r.winner) meow('welcome');
    }),
  ];
  const release = () => {
    if (disposed) return;
    disposed = true;
    for (const off of offs) off();
    document.removeEventListener('visibilitychange', onHidden);
    zoom.flush();
    marks.dispose();
    cats.dispose();
    mapView.dispose();
  };
  document.addEventListener('visibilitychange', onHidden);

  try {
    await engine.prepare(scene, camera);
  } catch (e) {
    release();
    throw e;
  }
  input.allowRun(false);
  const leaveView = stage.pushView(scene, camera);
  offs.push(stage.onFrame(tick));
  const offDebug = import.meta.env.DEV
    ? exposeForE2e(() => ({
        me: predictor && {
          x: predictor.motion.x,
          z: predictor.motion.z,
          ry: predictor.motion.ry,
          action: predictor.motion.action,
        },
        myCat: handle.mine.self?.cat ?? null,
        cats: list.map(({ id, x, z, ry, action }) => ({ id, x, z, ry, action })),
        camera: { ...viewer.view, yaw: viewer.yaw, at: camera.position.toArray() },
        ghosts: mapView.fader.ghostCount,
        drawCalls: engine.renderer.info.render.calls,
        triangles: engine.renderer.info.render.triangles,
        scriptMs: engine.scriptMs,
      }))
    : null;

  const spectating = () => !disposed && !alive();
  return {
    act(act) {
      if (disposed || !canAct() || !predictor) return;
      const { action } = predictor.motion;
      if (action === 'punch' || pendingAct === 'punch') return;
      if (act === 'punch' && predictor.punchWait > 0) return;
      if (act === 'eat' && status.bowl === null) return;
      pendingAct = act;
    },
    setRun(on) {
      running = on;
    },
    watchNext() {
      if (spectating()) watchNext();
    },
    watchFree() {
      if (spectating()) viewer.free();
    },
    dispose() {
      if (disposed) return;
      offDebug?.();
      release();
      leaveView();
    },
  };
};

interface CloneProbe {
  /** 예측한 내 씅질이(틱 단위). 구경 중이면 null */
  me: Omit<CloneCatView, 'id'> | null;
  myCat: string | null;
  /** 지금 그리는 자리 */
  cats: CloneCatView[];
  camera: CloneHudStatus['camera'] & { yaw: number; at: number[] };
  ghosts: number;
  drawCalls: number;
  triangles: number;
  scriptMs: number;
}

// e2e와 측정이 화면 속을 볼 수 있게 개발 서버에서만 연다
function exposeForE2e(read: () => CloneProbe): () => void {
  const w = window as Window & { __psvClone?: () => CloneProbe };
  w.__psvClone = read;
  return () => {
    if (w.__psvClone === read) delete w.__psvClone;
  };
}
