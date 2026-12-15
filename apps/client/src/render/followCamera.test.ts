import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { cameraRelativeMove, clampPitch, createFollowCamera } from './followCamera';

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
});
