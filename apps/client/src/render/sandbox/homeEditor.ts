import { moveFurniture, placementProblem, type PlacementProblem } from '@psv/game-core';
import { furnitureCenter, MAPS, type PlacedFurniture, type Vec2 } from '@psv/shared';
import { MathUtils, Plane, Quaternion, Raycaster, Vector2, Vector3 } from 'three';
import type { PerspectiveCamera } from 'three';
import type { HomeView } from '../home/homeView';

/** 꾸미기 모드가 저장소에 알리는 통로(SandboxHooks의 일부) */
export interface HomeEditHooks {
  /** 가구를 누름. null = 빈 바닥을 누름 */
  selectFurniture(id: string | null): void;
  /** 끌던 가구를 놓을 수 있는 자리에 놓았다 */
  placeFurniture(item: PlacedFurniture): void;
  /** 끌고 있는 자리에 못 놓는 이유가 바뀔 때만 */
  placementProblem(problem: PlacementProblem | null): void;
}

export interface HomeEditor {
  readonly active: boolean;
  set(editing: boolean, selectedId: string | null): void;
  /** 추적 카메라가 자리를 잡은 뒤에 부른다: 꾸미기 시점으로 부드럽게 넘어가고, 끝나면 돌아온다 */
  updateCamera(dtMs: number): void;
  dispose(): void;
}

const EDIT_PITCH = MathUtils.degToRad(57);
// 화면 세로(-1 아래 ~ 1 위)에서 방 남쪽 끝·북쪽 끝을 둘 자리. 아래 35%는 꾸미기 화면이 덮는다
const SOUTH_NDC_Y = -0.26;
const NORTH_NDC_Y = 0.72;
const SIDE_NDC_X = 0.92;
const EASE_MS = 450;
// 누르다 손가락이 이만큼(px) 움직이기 전에는 끌기로 보지 않는다
const DRAG_THRESHOLD_PX = 6;

const ROOM = MAPS.myroom;
const HALF_W = (ROOM.widthCells - 2) / 2;
const DEPTH = ROOM.depthCells - 2;
const SOUTH_Z = ROOM.depthCells - 1;

/** 방 전체가 꾸미기 화면 위쪽에 담기는 고정 시점(남쪽에서 내려다봄) */
export function editCameraPose(
  aspect: number,
  fovDeg: number,
  out: { eye: Vector3; look: Vector3 },
): void {
  const tan = Math.tan(MathUtils.degToRad(fovDeg) / 2);
  const sin = Math.sin(EDIT_PITCH);
  const cos = Math.cos(EDIT_PITCH);
  // 바라보는 점에서 남쪽·북쪽 끝까지의 거리는 카메라 거리에 비례한다
  const south = (-SOUTH_NDC_Y * tan) / (sin - SOUTH_NDC_Y * tan * cos);
  const north = (NORTH_NDC_Y * tan) / (sin - NORTH_NDC_Y * tan * cos);
  // 가로는 카메라에 가장 가까운 남쪽 끝이 가장 넓게 보인다
  const distance = Math.max(
    DEPTH / (south + north),
    HALF_W / (SIDE_NDC_X * tan * aspect * (1 - south * cos)),
  );
  out.look.set(ROOM.widthCells / 2, 0, SOUTH_Z - south * distance);
  out.eye.set(out.look.x, distance * sin, out.look.z + distance * cos);
}

interface Press {
  pointerId: number;
  startX: number;
  startY: number;
  id: string | null;
  /** 가구 가운데 - 잡은 바닥 자리 */
  grabX: number;
  grabZ: number;
  /** 끌기 시작했으면 가구 가운데가 갈 바닥 자리(칸에 맞추기 전) */
  at: Vec2 | null;
  /** 지금 임시로 보이는 자리 */
  item: PlacedFurniture | null;
}

/** 마이룸 꾸미기: 캔버스에서 가구를 고르고 끌어 옮기는 손놀림과 고정 시점 */
export function createHomeEditor(
  canvas: HTMLCanvasElement,
  camera: PerspectiveCamera,
  view: Pick<HomeView, 'pick' | 'preview' | 'select' | 'setGrid'>,
  layout: () => readonly PlacedFurniture[],
  hooks: HomeEditHooks,
): HomeEditor {
  const ray = new Raycaster();
  const ndc = new Vector2();
  const floor = new Plane(new Vector3(0, 1, 0), 0);
  const hit = new Vector3();
  const pose = { eye: new Vector3(), look: new Vector3() };
  const followTurn = new Quaternion();
  const editTurn = new Quaternion();
  let active = false;
  let blend = 0;
  let press: Press | null = null;
  let problem: PlacementProblem | null = null;

  const aim = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
    ray.setFromCamera(ndc, camera);
  };

  const report = (next: PlacementProblem | null) => {
    if (next === problem) return;
    problem = next;
    hooks.placementProblem(next);
  };

  const endPress = () => {
    if (press?.item) view.preview(null, true);
    press = null;
    report(null);
  };

  const onDown = (e: PointerEvent) => {
    if (!active) return;
    // 바깥 요소가 듣는 조이스틱·시점 회전이 시작되지 않게
    e.stopPropagation();
    if (press) {
      if (!e.isPrimary) return;
      // 다른 터치가 없는 첫 손가락: 놓친 pointerup으로 남은 누름을 끝낸다
      endPress();
    }
    aim(e);
    const id = view.pick(ray);
    const item = layout().find((f) => f.id === id);
    press = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      id: item?.id ?? null,
      grabX: 0,
      grabZ: 0,
      at: null,
      item: null,
    };
    if (item) {
      const at = furnitureCenter(item);
      if (ray.ray.intersectPlane(floor, hit)) {
        press.grabX = at.x - hit.x;
        press.grabZ = at.z - hit.z;
      }
      hooks.selectFurniture(item.id);
    }
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // 합성 이벤트는 잡을 수 없지만 캔버스 위에서는 계속 받는다
    }
  };

  const onMove = (e: PointerEvent) => {
    if (press?.pointerId !== e.pointerId || !press.id) return;
    const { id, startX, startY } = press;
    if (!press.at && Math.hypot(e.clientX - startX, e.clientY - startY) < DRAG_THRESHOLD_PX) return;
    const now = layout();
    const from = now.find((f) => f.id === id);
    if (!from) {
      endPress();
      return;
    }
    aim(e);
    if (!ray.ray.intersectPlane(floor, hit)) return;
    press.at = { x: hit.x + press.grabX, z: hit.z + press.grabZ };
    const item = moveFurniture(from, press.at);
    const seen = press.item;
    if (seen?.x === item.x && seen.z === item.z && seen.rot === item.rot) return;
    press.item = item;
    const bad = placementProblem(now, item);
    view.preview(item, bad === null);
    report(bad);
  };

  const onUp = (e: PointerEvent) => {
    if (press?.pointerId !== e.pointerId) return;
    const { id, at, startX, startY } = press;
    if (at) {
      // 끄는 동안 다른 손가락으로 돌렸을 수 있어 최신 배치로 자리를 다시 정한다
      const now = layout();
      const from = now.find((f) => f.id === id);
      const item = from && moveFurniture(from, at);
      const moved = item && (from.x !== item.x || from.z !== item.z);
      // 놓은 배치가 먼저 화면에 들어온 뒤 임시 자리를 치워야 옛 자리로 튀지 않는다
      if (moved && !placementProblem(now, item)) hooks.placeFurniture(item);
    } else if (!id && Math.hypot(e.clientX - startX, e.clientY - startY) < DRAG_THRESHOLD_PX) {
      hooks.selectFurniture(null);
    }
    endPress();
  };

  const onCancel = (e: PointerEvent) => {
    if (press?.pointerId === e.pointerId) endPress();
  };

  const onWheel = (e: WheelEvent) => {
    if (active) e.stopPropagation();
  };

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('wheel', onWheel, { passive: true });

  return {
    get active() {
      return active;
    },
    set(editing, selectedId) {
      if (editing !== active) {
        active = editing;
        view.setGrid(editing);
        if (!editing) endPress();
      }
      view.select(editing ? selectedId : null);
    },
    updateCamera(dtMs) {
      blend = MathUtils.clamp(blend + ((active ? 1 : -1) * dtMs) / EASE_MS, 0, 1);
      if (blend === 0) return;
      const k = MathUtils.smoothstep(blend, 0, 1);
      editCameraPose(camera.aspect, camera.fov, pose);
      followTurn.copy(camera.quaternion);
      camera.position.lerp(pose.eye, k);
      // 회전만 따로 섞으려고 꾸미기 시점의 방향을 잠깐 만든다
      hit.copy(camera.position);
      camera.position.copy(pose.eye);
      camera.lookAt(pose.look);
      editTurn.copy(camera.quaternion);
      camera.position.copy(hit);
      camera.quaternion.slerpQuaternions(followTurn, editTurn, k);
    },
    dispose() {
      press = null;
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
      canvas.removeEventListener('wheel', onWheel);
    },
  };
}
