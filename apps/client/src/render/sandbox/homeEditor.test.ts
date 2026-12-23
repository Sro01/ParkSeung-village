import type { PlacementProblem } from '@psv/game-core';
import type { PlacedFurniture } from '@psv/shared';
import { PerspectiveCamera, Vector3 } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHomeEditor, editCameraPose, type HomeEditor } from './homeEditor';

const W = 844;
const H = 390;

function editCamera(aspect = W / H): PerspectiveCamera {
  const camera = new PerspectiveCamera(50, aspect, 0.1, 300);
  const pose = { eye: new Vector3(), look: new Vector3() };
  editCameraPose(aspect, camera.fov, pose);
  camera.position.copy(pose.eye);
  camera.lookAt(pose.look);
  camera.updateMatrixWorld();
  return camera;
}

const project = (camera: PerspectiveCamera, x: number, z: number) =>
  new Vector3(x, 0, z).project(camera);

describe('editCameraPose', () => {
  it.each([
    ['폰 가로', W / H],
    ['정사각형', 1],
    ['세로', 390 / 844],
  ])('%s: 방 네 구석이 화면에 들어오고 아래 35%%는 비운다', (_name, aspect) => {
    const camera = editCamera(aspect);
    for (const x of [1, 11])
      for (const z of [1, 9]) {
        const p = project(camera, x, z);
        expect(Math.abs(p.x)).toBeLessThan(0.95);
        expect(p.y).toBeGreaterThan(-0.3);
        expect(p.y).toBeLessThan(0.8);
      }
  });
});

describe('createHomeEditor', () => {
  const chair: PlacedFurniture = { id: 'furn_chair', x: 2, z: 2, rot: 0 };
  const lamp: PlacedFurniture = { id: 'furn_lamp', x: 5, z: 2, rot: 0 };
  let canvas: HTMLCanvasElement;
  let camera: PerspectiveCamera;
  let editor: HomeEditor;
  let picked: string | null;
  let layout: PlacedFurniture[];
  const view = { pick: vi.fn(() => picked), preview: vi.fn(), select: vi.fn(), setGrid: vi.fn() };
  const selectFurniture = vi.fn();
  const placementProblem = vi.fn<(p: PlacementProblem | null) => void>();
  const placeFurniture = vi.fn((item: PlacedFurniture) => {
    layout = [...layout.filter((f) => f.id !== item.id), item];
  });

  /** 바닥의 (x, z)를 가리키는 포인터 */
  const pointer = (type: string, x: number, z: number, props: Partial<PointerEvent> = {}) => {
    const p = project(camera, x, z);
    const event = new MouseEvent(type, {
      bubbles: true,
      clientX: ((p.x + 1) / 2) * W,
      clientY: ((1 - p.y) / 2) * H,
    });
    canvas.dispatchEvent(Object.assign(event, props));
  };

  beforeEach(() => {
    vi.clearAllMocks();
    layout = [chair, lamp];
    picked = null;
    canvas = document.createElement('canvas');
    document.body.append(canvas);
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, W, H));
    camera = editCamera();
    editor = createHomeEditor(canvas, camera, view, () => layout, {
      selectFurniture,
      placementProblem,
      placeFurniture,
    });
  });
  afterEach(() => {
    editor.dispose();
    canvas.remove();
  });

  it('꾸미기 중에만 포인터를 잡고, 그동안 조이스틱 쪽으로 넘기지 않는다', () => {
    const outer = vi.fn();
    document.body.addEventListener('pointerdown', outer);
    pointer('pointerdown', 5, 5);
    expect(outer).toHaveBeenCalledTimes(1);
    expect(view.pick).not.toHaveBeenCalled();
    editor.set(true, null);
    expect(view.setGrid).toHaveBeenCalledWith(true);
    pointer('pointerdown', 5, 5);
    expect(outer).toHaveBeenCalledTimes(1);
    pointer('pointerup', 5, 5);
    expect(selectFurniture).toHaveBeenCalledWith(null);
    document.body.removeEventListener('pointerdown', outer);
  });

  it('추적 시점에서 꾸미기 시점으로 자리와 방향이 모두 넘어간다', () => {
    const goal = editCamera();
    camera.position.set(6, 3, 14);
    camera.lookAt(6, 1, 7);
    editor.set(true, null);
    editor.updateCamera(1000);
    expect(camera.position.distanceTo(goal.position)).toBeLessThan(1e-6);
    expect(camera.quaternion.angleTo(goal.quaternion)).toBeLessThan(1e-6);
  });

  it('잡은 자리를 지키며 끌고, 놓을 수 있는 칸이면 놓는다', () => {
    editor.set(true, null);
    picked = 'furn_chair';
    pointer('pointerdown', 2.9, 2.9);
    expect(selectFurniture).toHaveBeenCalledWith('furn_chair');
    pointer('pointermove', 2.9, 5.9);
    expect(view.preview).toHaveBeenLastCalledWith({ ...chair, z: 5 }, true);
    pointer('pointerup', 2.9, 5.9);
    expect(placeFurniture).toHaveBeenCalledWith({ ...chair, z: 5 });
    expect(view.preview).toHaveBeenLastCalledWith(null, true);
  });

  it('겹치는 칸이면 이유를 한 번만 알리고, 놓으면 제자리로 돌린다', () => {
    editor.set(true, null);
    picked = 'furn_chair';
    pointer('pointerdown', 2.5, 2.5);
    pointer('pointermove', 5.5, 2.5);
    pointer('pointermove', 5.6, 2.5);
    expect(view.preview).toHaveBeenLastCalledWith({ ...chair, x: 5 }, false);
    expect(placementProblem.mock.calls).toEqual([['overlap']]);
    pointer('pointerup', 5.6, 2.5);
    expect(placeFurniture).not.toHaveBeenCalled();
    expect(view.preview).toHaveBeenLastCalledWith(null, true);
    expect(placementProblem).toHaveBeenLastCalledWith(null);
  });

  it('pointerup을 놓쳐도 새 첫 손가락으로 이어 가고, 두 번째 손가락은 무시한다', () => {
    editor.set(true, null);
    picked = 'furn_chair';
    pointer('pointerdown', 2.5, 2.5, { pointerId: 1, isPrimary: true });
    pointer('pointermove', 2.5, 5.5, { pointerId: 1, isPrimary: true });
    picked = 'furn_lamp';
    pointer('pointerdown', 5.5, 2.5, { pointerId: 2, isPrimary: false });
    expect(selectFurniture).toHaveBeenLastCalledWith('furn_chair');
    pointer('pointerdown', 5.5, 2.5, { pointerId: 3, isPrimary: true });
    expect(view.preview).toHaveBeenLastCalledWith(null, true);
    expect(selectFurniture).toHaveBeenLastCalledWith('furn_lamp');
    pointer('pointermove', 5.5, 4.5, { pointerId: 3, isPrimary: true });
    pointer('pointerup', 5.5, 4.5, { pointerId: 3, isPrimary: true });
    expect(placeFurniture.mock.calls).toEqual([[{ ...lamp, z: 4 }]]);
  });

  it.each([
    ['돌린 모습으로 놓는다', 5.5, { x: 5, z: 4 }],
    ['돌린 모습이 문 앞에 걸리면 놓지 않는다', 6.5, null],
  ])('끄는 중에 돌리면 %s', (_name, z, placed) => {
    const sofa: PlacedFurniture = { id: 'furn_sofa', x: 1, z: 1, rot: 0 };
    const turned: PlacedFurniture = { ...sofa, x: 2, rot: 1 };
    layout = [sofa];
    editor.set(true, null);
    picked = sofa.id;
    pointer('pointerdown', 2.5, 1.5);
    pointer('pointermove', 5.5, z);
    expect(view.preview).toHaveBeenLastCalledWith({ ...sofa, x: 4, z: z - 0.5 }, true);
    layout = [turned];
    pointer('pointerup', 5.5, z);
    expect(placeFurniture.mock.calls).toEqual(placed ? [[{ ...turned, ...placed }]] : []);
  });
});
