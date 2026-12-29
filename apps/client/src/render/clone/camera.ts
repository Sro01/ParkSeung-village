import { propArea } from '@psv/game-core';
import { PROP_FOOTPRINTS, type CloneMapDef, type Vec2 } from '@psv/shared';
import { MathUtils, type PerspectiveCamera, type Vector3 } from 'three';
import { cameraRelativeMove, createFollowCamera, type CameraZoom } from '../followCamera';
import type { CloneCamera } from './types';

/** 바라보는 높이(씅질이 발밑 기준, m). 사람보다 낮은 고양이의 등쯤 */
export const CAT_LOOK_HEIGHT = 0.7;
// 바닥의 씅질이들이 한눈에 들어오고 앞도 보이는 각
const START_PITCH = 0.42;

/** 자유시점 */
const FLY = {
  speed: 9,
  /** 맵 가장자리에서 이만큼 안쪽까지(실내 벽의 두께보다 조금 넓다) */
  edge: 1.4,
  low: 0.6,
  /** 거실 벽보다 조금 낮다 */
  high: 8.5,
  minPitch: -0.5,
  maxPitch: 1.4,
};

/** 카메라가 가구 속에 들어갔을 때 당기는 방식 */
const PULL = {
  /** 이보다 낮은 소품은 카메라를 덮지 않는다 */
  minHeight: 1.5,
  /** 가구 겉에서 띄우는 거리 */
  gap: 0.5,
  step: 0.25,
  /** 이보다 가까이 당겨야 하면 두고 반투명 가림에 맡긴다 */
  nearest: 2,
  tauMs: 140,
};

// 90도 돌린 발자국의 계산 오차
const EDGE = 0.01;

/** 카메라가 들어가면 화면이 막히는 덩어리. 벽은 안쪽에서만 보여 카메라가 넘어가도 된다 */
type Bulk = ReturnType<typeof propArea> & { top: number };
export function bulksOf(map: CloneMapDef): Bulk[] {
  const w = map.widthCells * map.cellSize;
  const d = map.depthCells * map.cellSize;
  return map.props.flatMap((p) => {
    const { h, walkable } = PROP_FOOTPRINTS[p.kind];
    const area = propArea(p);
    const wall = area.x0 < EDGE || area.z0 < EDGE || area.x1 > w - EDGE || area.z1 > d - EDGE;
    return walkable || wall || h < PULL.minHeight ? [] : [{ ...area, top: h }];
  });
}

/** 가구 속에 들어가지 않는 가장 먼 카메라 거리 */
export function clearDistance(
  bulks: readonly Bulk[],
  at: Vec2,
  rig: { yaw: number; pitch: number; height: number },
  wanted: number,
): number {
  const { gap } = PULL;
  for (let far = wanted; far >= Math.min(wanted, PULL.nearest); far -= PULL.step) {
    const flat = Math.cos(rig.pitch) * far;
    const x = at.x + Math.sin(rig.yaw) * flat;
    const y = rig.height + Math.sin(rig.pitch) * far;
    const z = at.z + Math.cos(rig.yaw) * flat;
    const inside = bulks.some(
      ({ x0, z0, x1, z1, top }) =>
        y < top + gap && x > x0 - gap && x < x1 + gap && z > z0 - gap && z < z1 + gap,
    );
    if (!inside) return far;
  }
  return wanted;
}

type Flyer = { x: number; y: number; z: number };

/** 자유시점 한 프레임: 조이스틱이 가리키는 쪽으로, 앞뒤는 보는 쪽(위아래 포함)으로 난다. 맵 밖으로는 못 나간다 */
export function fly(
  map: Pick<CloneMapDef, 'widthCells' | 'depthCells' | 'cellSize'>,
  at: Flyer,
  move: Vec2,
  look: { yaw: number; pitch: number },
  dtMs: number,
): void {
  const step = (FLY.speed * dtMs) / 1000;
  const flat = cameraRelativeMove({ x: move.x, z: move.z * Math.cos(look.pitch) }, look.yaw);
  const inside = (v: number, cells: number) =>
    MathUtils.clamp(v, FLY.edge, cells * map.cellSize - FLY.edge);
  at.x = inside(at.x + flat.x * step, map.widthCells);
  at.z = inside(at.z + flat.z * step, map.depthCells);
  at.y = MathUtils.clamp(at.y + move.z * Math.sin(look.pitch) * step, FLY.low, FLY.high);
}

/** 다음으로 따라갈 씅질이. 보던 것이 목록에 없으면 처음부터. 아무도 없으면 null */
export function nextWatched(cats: readonly string[], current: string | null): string | null {
  return cats[(cats.indexOf(current ?? '') + 1) % cats.length] ?? null;
}

export interface CloneViewer {
  readonly view: CloneCamera;
  /** 이동 입력의 기준이 되는 방향 */
  readonly yaw: number;
  /** 씅질이를 따라간다. 처음부터 그 자리에 가 있는다. behind = 씅질이가 보는 쪽(주면 그 뒤에 선다) */
  follow(view: Exclude<CloneCamera, { kind: 'free' }>, at: Vec2, behind?: number): void;
  /** 지금 자리에서 자유시점으로 */
  free(): void;
  /** target = 따라가는 씅질이의 자리, move = 조이스틱(자유시점에서만 쓴다) */
  update(
    dtMs: number,
    target: Vec2 | null,
    move: Vec2,
    delta: { yaw: number; pitch: number },
    zoomFactor: number,
  ): void;
}

export function createCloneViewer(
  camera: PerspectiveCamera,
  map: CloneMapDef,
  zoom: CameraZoom,
): CloneViewer {
  const rig = createFollowCamera(camera, { pitch: START_PITCH });
  const focus = {
    x: (map.widthCells * map.cellSize) / 2,
    y: 0,
    z: (map.depthCells * map.cellSize) / 2,
  };
  let view: CloneCamera = { kind: 'free' };
  let pitch = START_PITCH;
  const bulks = bulksOf(map);
  /** 고른 거리에서 당긴 만큼(m) */
  let pulled = 0;

  const fit = (k: number) => {
    rig.height = zoom.height;
    pulled += (zoom.distance - clearDistance(bulks, focus, rig, zoom.distance) - pulled) * k;
    rig.distance = zoom.distance - pulled;
  };
  const place = (at: Vector3) => {
    fly(map, at, { x: 0, z: 0 }, { yaw: rig.yaw, pitch }, 0);
    camera.rotation.set(-pitch, rig.yaw, 0, 'YXZ');
  };
  fit(1);
  rig.snap(focus);
  place(camera.position);

  return {
    get view() {
      return view;
    },
    get yaw() {
      return rig.yaw;
    },
    follow(next, at, behind) {
      view = next;
      if (behind !== undefined) rig.yaw = behind + Math.PI;
      focus.x = at.x;
      focus.z = at.z;
      fit(1);
      rig.snap(focus);
    },
    free() {
      if (view.kind === 'free') return;
      view = { kind: 'free' };
      pitch = rig.pitch;
      place(camera.position);
    },
    update(dtMs, target, move, delta, zoomFactor) {
      if (view.kind === 'free') {
        rig.yaw += delta.yaw;
        pitch = MathUtils.clamp(pitch + delta.pitch, FLY.minPitch, FLY.maxPitch);
        fly(map, camera.position, move, { yaw: rig.yaw, pitch }, dtMs);
        place(camera.position);
        return;
      }
      zoom.update(zoomFactor, dtMs);
      if (target) {
        focus.x = target.x;
        focus.z = target.z;
      }
      fit(1 - Math.exp(-dtMs / PULL.tauMs));
      rig.update(focus, dtMs, delta);
    },
  };
}
