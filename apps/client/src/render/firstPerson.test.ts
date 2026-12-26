import { PerspectiveCamera, Vector3 } from 'three';
import { afterEach, expect, test, vi } from 'vitest';
import { createFirstPerson, MAX_LOOK_PITCH } from './firstPerson';
import { createFollowCamera } from './followCamera';

afterEach(() => vi.unstubAllGlobals());

function setup() {
  const camera = new PerspectiveCamera(50, 2, 0.1, 300);
  const rig = createFollowCamera(camera, { distance: 6, yaw: 0.8, pitch: 0.3 });
  const view = createFirstPerson(camera);
  const feet = { x: 3, y: 0, z: 4 };
  rig.snap(feet);
  const frame = (wanted: boolean, dPitch = 0) => {
    rig.update(feet, 16, { yaw: 0, pitch: 0 });
    view.update(16, wanted, feet, rig.yaw, dPitch);
  };
  const run = (wanted: boolean, n = 20) => {
    for (let i = 0; i < n; i++) frame(wanted);
  };
  return { camera, view, feet, frame, run };
}

test('0.25초에 걸쳐 눈으로 옮겨 갔다가 3인칭 카메라로 정확히 돌아온다', () => {
  const { camera, view, feet, run } = setup();
  run(false, 1);
  const third = camera.position.clone();
  const turn = camera.quaternion.clone();
  run(true, 8);
  expect([view.active, view.settled]).toEqual([true, false]);
  expect(camera.position.distanceTo(third)).toBeGreaterThan(0.5);
  run(true, 8);
  expect([view.settled, view.inside]).toEqual([true, true]);
  expect(camera.position.toArray()).toEqual([feet.x, 1.55, feet.z]);
  // 보는 쪽은 3인칭의 앞쪽 그대로다
  const ahead = camera.getWorldDirection(new Vector3());
  expect(Math.atan2(ahead.x, ahead.z)).toBeCloseTo(0.8 - Math.PI);
  expect(view.dir.distanceTo(ahead)).toBeLessThan(1e-6);
  expect(camera.fov).toBeGreaterThan(60);
  run(false);
  expect([view.active, view.inside, camera.fov, camera.near]).toEqual([false, false, 50, 0.1]);
  expect(camera.position.distanceTo(third)).toBeLessThan(1e-6);
  expect(camera.quaternion.angleTo(turn)).toBeLessThan(1e-6);
});

test('위아래로 75도까지 보고, 뛰면 눈도 그만큼 오른다', () => {
  const { camera, view, feet, frame, run } = setup();
  run(true);
  frame(true, 9);
  expect(view.dir.y).toBeCloseTo(-Math.sin(MAX_LOOK_PITCH));
  frame(true, -9);
  expect(view.dir.y).toBeCloseTo(Math.sin(MAX_LOOK_PITCH));
  feet.y = 0.8;
  frame(true);
  expect(camera.position.y).toBeCloseTo(2.35);
});

test('움직임을 줄인 기기에서는 바로 바뀐다', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const { view, frame } = setup();
  frame(true);
  expect(view.settled).toBe(true);
  frame(false);
  expect(view.active).toBe(false);
});
