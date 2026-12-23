// @vitest-environment node
import { readFileSync } from 'node:fs';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Vector3 } from 'three';
import { expect, it, vi } from 'vitest';
import { CAT_TUNING } from '@psv/game-core';

// 실제 glb를 파일에서 읽는다(네트워크 없이)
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
// 그림자 텍스처는 캔버스가 필요해 빈 그룹으로 대신한다
vi.mock('../engine', async () => {
  const { Group } = await import('three');
  return { createBlobShadow: () => new Group() };
});

const { createCatView } = await import('./catView');

it('추격 중 다리는 이동 속도에 맞춰 빨라져도 우는 입은 원래 속도(초당 3번)로 움직인다', async () => {
  const cat = await createCatView();
  cat.setState('chase', { speed: CAT_TUNING.chaseSpeed });
  for (let t = 0; t < 500; t += 10) cat.update(10);
  expect(cat.clip).toBe('wailFollow');

  // 2초 동안 뼈 각도가 평균을 아래에서 위로 지나는 횟수
  const samples: Record<string, number[]> = { Jaw: [], FrontUpperL: [] };
  for (let t = 0; t < 2000; t += 10) {
    cat.update(10);
    for (const name of Object.keys(samples)) {
      samples[name]!.push(cat.root.getObjectByName(name)!.rotation.x);
    }
  }
  const cycles = (v: number[]) => {
    const mid = (Math.min(...v) + Math.max(...v)) / 2;
    return v.filter((x, i) => i > 0 && v[i - 1]! < mid && x >= mid).length;
  };
  expect(cycles(samples.Jaw!)).toBeGreaterThanOrEqual(5);
  expect(cycles(samples.Jaw!)).toBeLessThanOrEqual(7);
  expect(cycles(samples.FrontUpperL!)).toBeGreaterThanOrEqual(11);

  // 추격이 끝나면 머리도 다음 동작으로 넘어간다(입을 다문다)
  cat.setState('idle');
  for (let t = 0; t < 1000; t += 10) cat.update(10);
  const open = Math.max(...samples.Jaw!) - Math.min(...samples.Jaw!);
  const jaw: number[] = [];
  for (let t = 0; t < 1000; t += 10) {
    cat.update(10);
    jaw.push(cat.root.getObjectByName('Jaw')!.rotation.x);
  }
  expect(Math.max(...jaw) - Math.min(...jaw)).toBeLessThan(open / 4);
  cat.dispose();
});

it('배웅했다가 다시 부르면 옛 자리에서 미끄러지지 않고 새 자리에서 시작한다', async () => {
  const cat = await createCatView();
  const at = () => cat.root.getObjectByName('Seungjil')!.position;
  cat.setPose({ x: 2, z: 2 }, 0.45, 0);
  cat.update(16);
  cat.resetPose();
  cat.setPose({ x: 6, z: 4.5 }, 0, 0);
  cat.update(16);
  expect(at().distanceTo(new Vector3(6, 0, 4.5))).toBeLessThan(1e-6);
  expect(cat.clip).toBe('idle');
  cat.dispose();
});

it('긁기: 뒷발로 선 채 두 앞발을 번갈아 끌어내린다', async () => {
  const cat = await createCatView();
  cat.setPose({ x: 0, z: 0 }, 0, 0);
  cat.setState('scratch');
  for (let t = 0; t < 600; t += 10) cat.update(10);
  const at = (name: string) => cat.root.getObjectByName(name)!.getWorldPosition(new Vector3());
  const gap: number[] = [];
  for (let t = 0; t < 1070; t += 10) {
    cat.update(10);
    cat.root.updateMatrixWorld(true);
    gap.push(at('FrontPawL').y - at('FrontPawR').y);
    expect(at('FrontPawL').y).toBeGreaterThan(at('HindFootL').y + 0.4);
    expect(at('Head').y).toBeGreaterThan(at('Hips').y + 0.4);
  }
  expect(Math.max(...gap)).toBeGreaterThan(0.25);
  expect(Math.min(...gap)).toBeLessThan(-0.25);
  cat.dispose();
});
