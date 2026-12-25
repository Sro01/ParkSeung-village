// @vitest-environment node
import { readFileSync } from 'node:fs';
import { Frustum, Matrix4, PerspectiveCamera, Vector3, type SkinnedMesh } from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { describe, expect, it, vi } from 'vitest';
import { loadGltf } from '../assets';
import { buildResidentGeometry, outfitLook, residentTemplate } from './residentModel';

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
const { createResidentView, residentUrl } = await import('./avatars');
const { createCrowd } = await import('./crowd');

const LONG = { top: 'top_long_white', bottom: 'bottom_long_navy', hat: null };
const SHORT = { top: 'top_short_yellow', bottom: 'bottom_skirt_pink', hat: 'hat_straw' };

describe.each(['female', 'male'] as const)('먼 주민의 단순한 몸 (%s)', (gender) => {
  it.each([LONG, SHORT])('윤곽은 같고 삼각형은 셋에 하나도 안 된다', async (outfit) => {
    const t = residentTemplate(await loadGltf(residentUrl(gender)));
    const shape = (detail: 'near' | 'far') => {
      const g = buildResidentGeometry(t, outfitLook(outfit), detail);
      g.computeBoundingBox();
      return { triangles: (g.index?.count ?? 0) / 3, box: g.boundingBox! };
    };
    const near = shape('near');
    const far = shape('far');
    expect(far.triangles).toBeLessThan(near.triangles / 3);
    expect(far.box.min.distanceTo(near.box.min)).toBeLessThan(0.002);
    expect(far.box.max.distanceTo(near.box.max)).toBeLessThan(0.002);
  });
});

describe('createCrowd', () => {
  const look = () => {
    const camera = new PerspectiveCamera(50, 2, 0.1, 300);
    camera.position.set(0, 1, 0);
    camera.updateMatrixWorld();
    const frustum = new Frustum().setFromProjectionMatrix(
      new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    return [camera.position, frustum] as const;
  };
  const meshes = (crowd: ReturnType<typeof createCrowd>) => ({
    body: crowd.root.getObjectByName('CrowdBodies') as SkinnedMesh,
    shadow: crowd.root.getObjectByName('CrowdShadows') as SkinnedMesh,
  });
  const triangles = (m: SkinnedMesh) => (m.visible ? m.geometry.drawRange.count / 3 : 0);

  it('몇 명이든 메시 둘로 그리고, 먼 사람·화면 밖·숨긴 사람·나간 사람만큼 가벼워진다', async () => {
    const crowd = createCrowd();
    const views = [];
    for (let i = 0; i < 9; i++) {
      const view = await createResidentView(i % 2 ? 'male' : 'female', LONG, crowd);
      view.root.position.set((i % 3) - 1, 0, -5);
      views.push(view);
    }
    crowd.update(...look());
    expect(crowd.root.children).toHaveLength(2);
    const { body, shadow } = meshes(crowd);
    const close = triangles(body);
    for (const v of views) v.root.position.z = -20;
    crowd.update(...look());
    const far = triangles(body);
    expect(far).toBeLessThan(close / 2);
    views[0]!.root.visible = false;
    crowd.update(...look());
    expect(triangles(body)).toBeLessThan(far);
    views[1]!.dispose();
    for (const v of views) v.root.position.z = 30;
    crowd.update(...look());
    expect(triangles(body)).toBe(0);
    expect(triangles(shadow)).toBe(0);
    crowd.dispose();
  });

  it('합친 몸의 꼭짓점이 혼자 그릴 때와 같은 자리에 온다', async () => {
    const crowd = createCrowd();
    const other = await createResidentView('male', SHORT, crowd);
    other.root.position.set(3, 0, -6);
    const merged = await createResidentView('female', LONG, crowd);
    const alone = await createResidentView('female', LONG);
    for (const v of [merged, alone]) {
      v.root.position.set(1, 0, -5);
      v.root.rotation.y = 0.7;
      v.setLocomotion(3);
      v.update(430);
      v.root.updateMatrixWorld(true);
    }
    crowd.update(...look());
    crowd.root.updateMatrixWorld(true);
    const { body } = meshes(crowd);
    body.skeleton.update();
    const own = alone.root.getObjectByName('ResidentMesh') as SkinnedMesh;
    own.skeleton.update();
    // three의 applyBoneTransform은 뼈 객체를 읽으므로, 셰이더처럼 계산해 둔 행렬로 옮긴다
    const place = (m: SkinnedMesh, i: number) => {
      const p = new Vector3().fromBufferAttribute(m.geometry.getAttribute('position'), i);
      const out = new Vector3();
      const bone = new Matrix4();
      for (let k = 0; k < 4; k++) {
        const w = m.geometry.getAttribute('skinWeight').getComponent(i, k);
        if (w === 0) continue;
        bone.fromArray(
          m.skeleton.boneMatrices!,
          m.geometry.getAttribute('skinIndex').getComponent(i, k) * 16,
        );
        out.addScaledVector(p.clone().applyMatrix4(bone), w);
      }
      return out;
    };
    const start = body.geometry.drawRange.count - own.geometry.index!.count;
    for (let i = 0; i < own.geometry.index!.count; i += 37) {
      const a = place(own, own.geometry.index!.getX(i));
      const b = place(body, body.geometry.index!.getX(start + i));
      expect(a.distanceTo(b)).toBeLessThan(0.001);
    }
    crowd.dispose();
  });
});
