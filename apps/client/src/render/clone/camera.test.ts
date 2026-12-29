import { CLONE_MAPS } from '@psv/shared';
import { BoxGeometry, Matrix4, PerspectiveCamera } from 'three';
import { describe, expect, it } from 'vitest';
import { cameraRelativeMove, createCameraZoom } from '../followCamera';
import { createBlocker, type Blocker } from '../sandbox/occlusion';
import {
  bulksOf,
  clearDistance,
  createCloneViewer,
  fly,
  nearCover,
  nextWatched,
  screenWay,
} from './camera';

const map = CLONE_MAPS.cloneLiving;
const NO_TURN = { yaw: 0, pitch: 0 };
const viewer = (solids: Blocker[] = []) => {
  const camera = new PerspectiveCamera();
  const zoom = createCameraZoom({ load: () => 6.5, save: () => undefined }, 0.7);
  return { camera, viewer: createCloneViewer(camera, map, zoom, () => solids) };
};

describe('구경 차례', () => {
  it('차례로 돌고, 보던 씅질이가 빠졌으면 처음부터, 아무도 없으면 null', () => {
    expect(nextWatched(['a', 'b'], 'a')).toBe('b');
    expect(nextWatched(['a', 'b'], 'b')).toBe('a');
    expect(nextWatched(['a', 'b'], 'c')).toBe('a');
    expect(nextWatched([], 'a')).toBeNull();
  });
});

describe('알림 화살표', () => {
  it('보는 쪽을 기준으로 앞은 위, 등 뒤는 아래, 오른쪽은 오른쪽이다', () => {
    const me = { x: 20, z: 15 };
    // yaw 0이면 북쪽(-Z)을 본다
    expect(screenWay(me, { x: 20, z: 3 }, 0)).toBeCloseTo(0);
    expect(screenWay(me, { x: 36, z: 15 }, 0)).toBeCloseTo(Math.PI / 2);
    expect(Math.abs(screenWay(me, { x: 20, z: 27 }, 0))).toBeCloseTo(Math.PI);
    // 서쪽을 보게 돌리면 북쪽은 오른쪽이다
    expect(screenWay(me, { x: 20, z: 3 }, Math.PI / 2)).toBeCloseTo(Math.PI / 2);
  });

  it('조이스틱을 화살표대로 밀면 그릇 쪽으로 간다', () => {
    const me = { x: 20, z: 15 };
    for (const bowl of map.bowls)
      for (let yaw = -3; yaw < 3; yaw += 0.7) {
        const way = screenWay(me, bowl, yaw);
        const step = cameraRelativeMove({ x: Math.sin(way), z: -Math.cos(way) }, yaw);
        const far = Math.hypot(bowl.x - me.x, bowl.z - me.z);
        expect(step.x).toBeCloseTo((bowl.x - me.x) / far);
        expect(step.z).toBeCloseTo((bowl.z - me.z) / far);
      }
  });
});

describe('자유시점', () => {
  it('어느 쪽으로 오래 날아도 맵 안에 남는다', () => {
    for (let yaw = 0; yaw < 6; yaw += 0.7)
      for (const pitch of [-0.5, 0.4, 1.4]) {
        const at = { x: 20, y: 4, z: 15 };
        for (let i = 0; i < 600; i++) fly(map, at, { x: 0.3, z: -0.9 }, { yaw, pitch }, 16);
        expect(at.x).toBeGreaterThan(1);
        expect(at.x).toBeLessThan(39);
        expect(at.z).toBeGreaterThan(1);
        expect(at.z).toBeLessThan(29);
        expect(at.y).toBeGreaterThan(0.5);
        expect(at.y).toBeLessThan(9);
      }
  });

  it('앞으로 밀면 보는 쪽으로 가고, 내려다보고 있으면 내려간다', () => {
    const at = { x: 20, y: 4, z: 15 };
    fly(map, at, { x: 0, z: -1 }, { yaw: 0, pitch: 0.5 }, 100);
    expect(at.z).toBeLessThan(15);
    expect(at.x).toBeCloseTo(20);
    expect(at.y).toBeLessThan(4);
  });
});

describe('따라가는 카메라', () => {
  it('등 뒤에 카메라가 들어갈 가구가 있으면 그 앞까지 당기고, 트인 곳에서는 고른 거리 그대로다', () => {
    const bulks = bulksOf(map);
    const rig = { yaw: Math.PI, pitch: 0.42, height: 0.7 };
    // 소파(20, 24)를 등지고 선다
    const sofa = clearDistance(bulks, { x: 20, z: 29 }, rig, 5);
    expect(sofa).toBeLessThan(5);
    expect(sofa).toBeGreaterThanOrEqual(2);
    expect(clearDistance(bulks, { x: 20, z: 15 }, { ...rig, yaw: Math.PI / 2 }, 5)).toBe(5);
  });

  it('씅질이가 보는 쪽을 등 뒤에서 보며 시작하고, 자유시점은 보던 자리에서 이어진다', () => {
    const { camera, viewer: v } = viewer();
    v.follow({ kind: 'me' }, { x: 20, z: 15 }, Math.PI / 2);
    expect(camera.position.x).toBeLessThan(18);
    const from = camera.position.clone();
    v.free();
    expect(v.view).toEqual({ kind: 'free' });
    v.update(16, null, { x: 0, z: 0 }, NO_TURN, 1);
    expect(camera.position.distanceTo(from)).toBeLessThan(0.01);
  });

  it('등 뒤에 서면 바로 앞의 소품이 화면을 덮을 때는 트인 쪽으로 돌아가 선다', () => {
    const { camera, viewer: v } = viewer();
    v.follow({ kind: 'me' }, { x: 20, z: 15 }, 0);
    const plain = v.yaw;
    const at = camera.position.clone().lerp({ x: 20, y: 0.7, z: 15 }, 0.3);
    const box = createBlocker(new BoxGeometry(2, 2, 2), new Matrix4().setPosition(at));
    expect(nearCover(camera, 6.5, [box])).toBeGreaterThan(0.2);
    const other = viewer([box]);
    other.viewer.follow({ kind: 'me' }, { x: 20, z: 15 }, 0);
    expect(other.viewer.yaw).not.toBe(plain);
    expect(nearCover(other.camera, 6.5, [box])).toBeLessThanOrEqual(0.02);
  });
});
