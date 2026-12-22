import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  CAMERA_TUNING,
  cameraRelativeMove,
  clampPitch,
  createCameraZoom,
  createFollowCamera,
  zoomLookHeight,
} from './followCamera';

describe('cameraRelativeMove', () => {
  it('yaw 0이면 그대로', () => {
    expect(cameraRelativeMove({ x: 1, z: -1 }, 0)).toEqual({ x: 1, z: -1 });
  });

  it('카메라가 +X 쪽(yaw 90°)에 있으면 앞은 -X, 오른쪽은 -Z', () => {
    const fwd = cameraRelativeMove({ x: 0, z: -1 }, Math.PI / 2);
    expect(fwd.x).toBeCloseTo(-1, 10);
    expect(fwd.z).toBeCloseTo(0, 10);
    const right = cameraRelativeMove({ x: 1, z: 0 }, Math.PI / 2);
    expect(right.x).toBeCloseTo(0, 10);
    expect(right.z).toBeCloseTo(-1, 10);
  });
});

describe('createFollowCamera', () => {
  it('pitch는 범위 안으로 제한된다', () => {
    const rig = createFollowCamera(new PerspectiveCamera());
    rig.update({ x: 0, y: 0, z: 0 }, 16, { yaw: 0, pitch: 10 });
    expect(rig.pitch).toBe(clampPitch(10));
    rig.update({ x: 0, y: 0, z: 0 }, 16, { yaw: 0, pitch: -10 });
    expect(rig.pitch).toBe(clampPitch(-10));
    expect(clampPitch(-10)).toBeGreaterThan(0);
  });

  it('snap하면 대상 뒤 distance 거리에서 대상을 본다', () => {
    const cam = new PerspectiveCamera();
    const rig = createFollowCamera(cam, { distance: 5, height: 0, pitch: 0.3 });
    rig.snap({ x: 2, y: 0, z: 3 });
    expect(cam.position.distanceTo(new Vector3(2, 0, 3))).toBeCloseTo(5, 6);
    expect(cam.position.z).toBeGreaterThan(3);
    const dir = cam.getWorldDirection(new Vector3());
    const toTarget = new Vector3(2, 0, 3).sub(cam.position).normalize();
    expect(dir.dot(toTarget)).toBeCloseTo(1, 6);
  });

  it('update는 대상 쪽으로 조금씩 따라가고 오래 지나면 도착한다', () => {
    const cam = new PerspectiveCamera();
    const rig = createFollowCamera(cam, { distance: 5, height: 0 });
    rig.snap({ x: 0, y: 0, z: 0 });
    const before = cam.position.x;
    rig.update({ x: 10, y: 0, z: 0 }, 16);
    expect(cam.position.x).toBeGreaterThan(before);
    expect(cam.position.x).toBeLessThan(before + 10);
    for (let i = 0; i < 200; i += 1) rig.update({ x: 10, y: 0, z: 0 }, 16);
    expect(cam.position.x).toBeCloseTo(before + 10, 3);
  });

  it('height를 바꾸면 그 높이를 바라본다', () => {
    const cam = new PerspectiveCamera();
    const rig = createFollowCamera(cam, { distance: 5, height: 1.3, pitch: 0.3 });
    rig.height = 0.9;
    rig.snap({ x: 0, y: 0, z: 0 });
    expect(cam.position.distanceTo(new Vector3(0, 0.9, 0))).toBeCloseTo(5, 6);
    const dir = cam.getWorldDirection(new Vector3());
    const toLook = new Vector3(0, 0.9, 0).sub(cam.position).normalize();
    expect(dir.dot(toLook)).toBeCloseTo(1, 6);
  });
});

describe('zoomLookHeight', () => {
  it('거리 4 이상은 기본 높이, 최소 거리에서 0.9, 그 사이는 선형', () => {
    expect(zoomLookHeight(6.5, 1.3)).toBe(1.3);
    expect(zoomLookHeight(4, 1.3)).toBe(1.3);
    expect(zoomLookHeight(CAMERA_TUNING.zoomMin, 1.3)).toBeCloseTo(0.5, 10);
    expect(zoomLookHeight(3, 1.3)).toBeCloseTo(0.98, 10);
    expect(zoomLookHeight(1, 1.3)).toBeCloseTo(0.5, 10);
  });
});

describe('createCameraZoom', () => {
  const store = (initial: number) => {
    const s = {
      value: initial,
      load: () => s.value,
      save: vi.fn((d: number) => {
        s.value = d;
      }),
    };
    return s;
  };

  it('저장값을 범위 안으로 읽는다', () => {
    expect(createCameraZoom(store(6.5), 1.3).distance).toBe(6.5);
    expect(createCameraZoom(store(100), 1.3).distance).toBe(CAMERA_TUNING.zoomMax);
    expect(createCameraZoom(store(0.5), 1.3).distance).toBe(CAMERA_TUNING.zoomMin);
  });

  it('배율을 곱하고 범위를 넘지 않으며 높이도 따라 바뀐다', () => {
    const z = createCameraZoom(store(4), 1.3);
    z.update(2, 16);
    expect(z.distance).toBe(8);
    z.update(2, 16);
    expect(z.distance).toBe(CAMERA_TUNING.zoomMax);
    z.update(0.01, 16);
    expect(z.distance).toBe(CAMERA_TUNING.zoomMin);
    expect(z.height).toBeCloseTo(CAMERA_TUNING.nearLookHeight, 10);
  });

  it('바뀐 값은 0.5초에 한 번만 저장하고, flush는 남은 값을 바로 저장한다', () => {
    const s = store(6.5);
    const z = createCameraZoom(s, 1.3);
    z.update(1, 16);
    expect(s.save).not.toHaveBeenCalled();
    // 처음 바뀐 값은 바로 저장
    z.update(1.1, 16);
    expect(s.save).toHaveBeenCalledTimes(1);
    // 약 1초(64프레임) 동안 매 프레임 바꿔도 2번 더(512ms·1024ms)
    for (let t = 0; t < 1024; t += 16) z.update(1.001, 16);
    expect(s.save).toHaveBeenCalledTimes(3);
    z.update(1.001, 16);
    z.flush();
    expect(s.save).toHaveBeenCalledTimes(4);
    expect(s.value).toBe(z.distance);
    z.flush();
    expect(s.save).toHaveBeenCalledTimes(4);
  });

  it('숫자가 아닌 배율·저장값은 무시한다', () => {
    const s = store(Number.NaN);
    const z = createCameraZoom(s, 1.3);
    expect(z.distance).toBe(6.5);
    z.update(Number.NaN, 16);
    z.update(Number.POSITIVE_INFINITY, 16);
    expect(z.distance).toBe(6.5);
    s.value = 8;
    z.update(1, 16);
    s.value = Number.NaN;
    z.update(1, 16);
    expect(z.distance).toBe(8);
    expect(s.save).not.toHaveBeenCalled();
  });

  it('다른 화면이 저장값을 바꾸면 그 값을 따른다', () => {
    const s = store(6.5);
    const z = createCameraZoom(s, 1.3);
    s.value = 10;
    z.update(1, 16);
    expect(z.distance).toBe(10);
    expect(s.save).not.toHaveBeenCalled();
  });
});
