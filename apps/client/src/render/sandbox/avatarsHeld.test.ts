// @vitest-environment node
import { readFileSync } from 'node:fs';
import { Vector3 } from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { describe, expect, it, vi } from 'vitest';
import { homeSeats, seatByKey } from '@psv/game-core';
import { furnitureDef, type Gender } from '@psv/shared';

// 실제 glb를 파일에서 읽어 주민 뷰를 만든다(네트워크 없이)
vi.mock('../assets', () => ({
  loadGltf: async (url: string): Promise<GLTF> => {
    const buf = readFileSync(new URL(`../../../public${url}`, import.meta.url));
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    await MeshoptDecoder.ready;
    return new Promise((res, rej) =>
      new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parse(ab, '', res, rej),
    );
  },
}));

const { createResidentView } = await import('./avatars');
const { seatPlace } = await import('./seating');
const { SWING_ROPE_X } = await import('./swing');
const OUTFIT = { top: 'top_long_white', bottom: 'bottom_long_navy', hat: null };
const HELD_IN_ROOT: Record<Gender, [number, number, number]> = {
  male: [0, 1.0, 0.37],
  female: [0, 0.98, 0.37],
};

function worldOf(view: Awaited<ReturnType<typeof createResidentView>>, name: string) {
  view.root.updateMatrixWorld(true);
  const node = view.root.getObjectByName(name);
  return new Vector3().setFromMatrixPosition(node!.matrixWorld);
}

describe.each(['male', 'female'] as const)('안은 받침 위치 (%s)', (gender) => {
  it('정지 hold에서는 루트 기준 원래 자리와 같다(수 mm 이내)', async () => {
    const view = await createResidentView(gender, OUTFIT);
    view.setLocomotion(0, 'hold');
    for (let t = 0; t < 1500; t += 50) {
      view.update(50);
      const held = new Vector3().setFromMatrixPosition(
        (view.root.updateMatrixWorld(true), view.anchor('held').matrixWorld),
      );
      expect(held.distanceTo(new Vector3(...HELD_IN_ROOT[gender]))).toBeLessThan(0.004);
    }
    view.dispose();
  });

  it('holdWalk 중 받침–팔뚝 거리가 걸음 내내 거의 일정하다', async () => {
    const view = await createResidentView(gender, OUTFIT);
    view.setLocomotion(3, 'hold');
    for (let t = 0; t < 1000; t += 50) view.update(50);
    let min = Infinity;
    let max = -Infinity;
    let hipsMin = Infinity;
    let hipsMax = -Infinity;
    for (let t = 0; t < 1200; t += 20) {
      view.update(20);
      const arms = worldOf(view, 'B_ForeArmL').add(worldOf(view, 'B_ForeArmR')).multiplyScalar(0.5);
      const held = new Vector3().setFromMatrixPosition(view.anchor('held').matrixWorld);
      const d = held.distanceTo(arms);
      min = Math.min(min, d);
      max = Math.max(max, d);
      const y = worldOf(view, 'B_Hips').y;
      hipsMin = Math.min(hipsMin, y);
      hipsMax = Math.max(hipsMax, y);
    }
    // 엉덩이는 실제로 들썩이지만(약 33mm) 받침이 따라가므로 거리 변동은 1mm 미만
    expect(hipsMax - hipsMin).toBeGreaterThan(0.025);
    expect(max - min).toBeLessThan(0.001);
    view.dispose();
  });
});

describe.each(['male', 'female'] as const)('앉기·눕기 (%s)', (gender) => {
  const run = (view: Awaited<ReturnType<typeof createResidentView>>, ms: number) => {
    for (let t = 0; t < ms; t += 50) view.update(50);
  };

  it('움직이기 전까지 계속 앉아 있고, 이모트에도 일어나지 않는다', async () => {
    const view = await createResidentView(gender, OUTFIT);
    view.setLocomotion(0, 'lapSit');
    run(view, 1000);
    const hips = worldOf(view, 'B_Hips').y;
    expect(hips).toBeLessThan(0.5);
    view.play('wave');
    run(view, 20_000);
    expect(view.resting).toBe(true);
    expect(Math.abs(worldOf(view, 'B_Hips').y - hips)).toBeLessThan(0.05);
    view.setLocomotion(3, 'lapSit');
    expect(view.resting).toBe(false);
    view.dispose();
  });

  it.each(['lapSit', 'bellyNap'] as const)(
    '%s: 씅질이가 먼저 일어나면 가만히 있어도 선 자세로 돌아온다',
    async (rest) => {
      const view = await createResidentView(gender, OUTFIT);
      view.setLocomotion(0, '');
      run(view, 1000);
      const standing = worldOf(view, 'B_Hips').y;
      view.setLocomotion(0, rest);
      run(view, 1000);
      expect(worldOf(view, 'B_Hips').y).toBeLessThan(standing - 0.2);
      view.setLocomotion(0, '');
      run(view, 1000);
      expect(view.resting).toBe(false);
      expect(Math.abs(worldOf(view, 'B_Hips').y - standing)).toBeLessThan(0.05);
      view.dispose();
    },
  );

  it('낮잠은 땅에 완전히 눕고, 배 위 씅질이는 머리 쪽을 본다', async () => {
    const view = await createResidentView(gender, OUTFIT);
    view.setLocomotion(0, 'bellyNap');
    run(view, 1000);
    const head = worldOf(view, 'B_Head');
    const foot = worldOf(view, 'B_FootL');
    expect(head.y).toBeLessThan(0.35);
    expect(foot.y).toBeLessThan(0.35);
    const anchor = view.anchor('bellyNap');
    const at = new Vector3().setFromMatrixPosition(anchor.matrixWorld);
    const facing = anchor.getWorldDirection(new Vector3());
    const toHead = head.clone().sub(at).setY(0);
    expect(toHead.length()).toBeGreaterThan(0.4);
    expect(facing.dot(toHead.normalize())).toBeGreaterThan(0.99);
    view.dispose();
  });

  /** 가구에 앉힌 뒤 뼈의 자리(가구를 돌리지 않았을 때 방 좌표) */
  const seated = async (id: string) => {
    const spot = seatByKey(homeSeats([{ id, x: 4, z: 4, rot: 0 }]), `${id}:0`)!;
    const place = seatPlace(spot);
    const view = await createResidentView(gender, OUTFIT);
    view.root.position.set(place.x, place.y, place.z);
    view.root.rotation.y = place.ry;
    view.setLocomotion(0, place.activity);
    run(view, 1500);
    return { view, top: furnitureDef(id)!.perch!, spot };
  };

  it.each(['furn_chair', 'furn_sofa'])(
    '%s: 엉덩이가 윗면에 닿고 발은 아래로 늘어진다',
    async (id) => {
      const { view, top } = await seated(id);
      // 엉덩이 뼈에서 살 아래쪽까지 약 0.1m
      expect(worldOf(view, 'B_Hips').y - top).toBeGreaterThan(0.08);
      expect(worldOf(view, 'B_Hips').y - top).toBeLessThan(0.13);
      const foot = worldOf(view, 'B_FootL').y;
      expect(foot).toBeLessThan(top);
      expect(foot).toBeGreaterThan(0.1);
      expect(view.resting).toBe(true);
      view.dispose();
    },
  );

  it.each(['chairSeat', 'floorSeat', 'swingSeat'] as const)(
    '%s: 앉은 채 손을 뻗으면 하체는 그대로 두고 팔만 움직였다가 되돌아온다',
    async (seat) => {
      const view = await createResidentView(gender, OUTFIT);
      const hold = (ms: number, bone: string) => {
        const from = worldOf(view, bone);
        let most = 0;
        for (let t = 0; t < ms; t += 50) {
          view.setLocomotion(0, seat);
          view.update(50);
          most = Math.max(most, worldOf(view, bone).distanceTo(from));
        }
        return most;
      };
      view.setLocomotion(0, seat);
      run(view, 1000);
      const before = worldOf(view, 'B_ForeArmR');
      for (const clip of ['pat', 'pet', 'give', 'bitten', 'wave'] as const) {
        view.play(clip);
        expect(hold(500, 'B_ForeArmR'), clip).toBeGreaterThan(0.05);
        view.play(clip);
        expect(hold(500, 'B_FootL'), clip).toBeLessThan(0.02);
        expect(view.resting).toBe(true);
        hold(4000, 'B_Hips');
        expect(worldOf(view, 'B_ForeArmR').distanceTo(before), clip).toBeLessThan(0.02);
      }
      view.dispose();
    },
  );

  it('앉은 채 물려 일어나면 선 자세로 물린 동작을 잇고, 누워 있으면 동작을 하지 않는다', async () => {
    const view = await createResidentView(gender, OUTFIT);
    view.setLocomotion(0, '');
    run(view, 1000);
    const standing = worldOf(view, 'B_Hips').y;
    view.setLocomotion(0, 'chairSeat');
    run(view, 1000);
    view.play('bitten');
    run(view, 100);
    view.setLocomotion(0, '');
    run(view, 600);
    expect(worldOf(view, 'B_Hips').y).toBeGreaterThan(standing - 0.15);
    view.setLocomotion(0, 'bedSeat');
    run(view, 3000);
    const hand = worldOf(view, 'B_ForeArmR');
    view.play('pat');
    run(view, 500);
    expect(worldOf(view, 'B_ForeArmR').distanceTo(hand)).toBeLessThan(0.05);
    view.dispose();
  });

  it('그네: 엉덩이가 판에 닿고 두 손이 줄을 잡는다', async () => {
    const view = await createResidentView(gender, OUTFIT);
    view.setLocomotion(0, 'swingSeat');
    run(view, 1000);
    // 앉는 면보다 0.04m 내려 그린다(seating의 sink)
    const hips = worldOf(view, 'B_Hips').y - 0.04;
    expect(hips).toBeGreaterThan(0.08);
    expect(hips).toBeLessThan(0.13);
    for (const [side, sign] of [
      ['L', 1],
      ['R', -1],
    ] as const) {
      const elbow = view.root.getObjectByName(`B_ForeArm${side}`)!;
      view.root.updateMatrixWorld(true);
      const hand = elbow.localToWorld(new Vector3(0, 0.22, 0));
      expect(Math.hypot(hand.x - sign * SWING_ROPE_X, hand.z)).toBeLessThan(0.05);
    }
    expect(view.resting).toBe(true);
    view.dispose();
  });

  it('침대: 머리는 베개(가구 뒤쪽)에, 발은 앞쪽에 두고 눕는다', async () => {
    const { view, top, spot } = await seated('furn_bed');
    const head = worldOf(view, 'B_Head');
    // 머리 뼈는 목 언저리라 얼굴 가운데는 0.25m쯤 더 뒤에 있다(베개 가운데 -1.0)
    expect(head.z - spot.z).toBeLessThan(-0.65);
    expect(worldOf(view, 'B_FootL').z - spot.z).toBeGreaterThan(0.4);
    expect(head.y - top).toBeGreaterThan(0.05);
    expect(head.y - top).toBeLessThan(0.3);
    view.dispose();
  });
});
