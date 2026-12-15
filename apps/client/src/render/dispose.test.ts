import {
  BoxGeometry,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Texture,
} from 'three';
import { describe, expect, it, vi } from 'vitest';
import { disposeObject, isShared, markShared, unmarkShared } from './dispose';

function spyDispose(resource: { dispose(): unknown }) {
  return vi.spyOn(resource, 'dispose');
}

describe('disposeObject', () => {
  it('중첩 그룹 아래의 지오메트리·재질·재질에 물린 텍스처를 모두 해제하고 부모에서 떼어 낸다', () => {
    const scene = new Scene();
    const outer = new Group();
    const inner = new Group();
    scene.add(outer);
    outer.add(inner);

    const geoA = new BoxGeometry();
    const map = new Texture();
    const normalMap = new Texture();
    const emissiveMap = new Texture();
    const matA = new MeshStandardMaterial({ map, normalMap, emissiveMap });
    outer.add(new Mesh(geoA, matA));

    const geoB = new SphereGeometry();
    const alphaMap = new Texture();
    const matB = new MeshBasicMaterial({ alphaMap });
    inner.add(new Mesh(geoB, matB));

    const spies = [geoA, map, normalMap, emissiveMap, matA, geoB, alphaMap, matB].map(spyDispose);

    disposeObject(outer);

    for (const s of spies) expect(s).toHaveBeenCalled();
    expect(outer.parent).toBeNull();
    expect(scene.children).toHaveLength(0);
  });

  it('재질 배열의 재질과 텍스처를 모두 해제한다', () => {
    const t1 = new Texture();
    const t2 = new Texture();
    const m1 = new MeshBasicMaterial({ map: t1 });
    const m2 = new MeshStandardMaterial({ roughnessMap: t2 });
    const mesh = new Mesh(new BoxGeometry(), [m1, m2]);
    const spies = [t1, t2, m1, m2].map(spyDispose);

    disposeObject(mesh);

    for (const s of spies) expect(s).toHaveBeenCalled();
  });

  it('ShaderMaterial 유니폼의 텍스처도 해제한다', () => {
    const tex = new Texture();
    const mat = new ShaderMaterial({ uniforms: { uTex: { value: tex } } });
    const spy = spyDispose(tex);
    disposeObject(new Mesh(new BoxGeometry(), mat));
    expect(spy).toHaveBeenCalled();
  });

  it('InstancedMesh 자체 버퍼도 해제한다', () => {
    const mesh = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial(), 4);
    const spy = spyDispose(mesh);
    disposeObject(mesh);
    expect(spy).toHaveBeenCalled();
  });

  it('씬의 배경 텍스처도 해제한다', () => {
    const scene = new Scene();
    const bg = new Texture();
    scene.background = bg;
    const spy = spyDispose(bg);
    disposeObject(scene);
    expect(spy).toHaveBeenCalled();
  });

  it('공유 표시된 지오메트리·재질·텍스처는 건너뛰고 나머지만 해제한다', () => {
    const sharedGeo = new BoxGeometry();
    const sharedTex = new Texture();
    const sharedMat = new MeshBasicMaterial({ map: sharedTex });
    markShared(sharedGeo, sharedMat, sharedTex);

    const ownTex = new Texture();
    const ownMat = new MeshStandardMaterial({ map: ownTex });

    const group = new Group();
    group.add(new Mesh(sharedGeo, sharedMat));
    group.add(new Mesh(sharedGeo, ownMat));

    const sharedSpies = [sharedGeo, sharedMat, sharedTex].map(spyDispose);
    const ownSpies = [ownMat, ownTex].map(spyDispose);

    disposeObject(group);

    for (const s of sharedSpies) expect(s).not.toHaveBeenCalled();
    for (const s of ownSpies) expect(s).toHaveBeenCalled();
  });

  it('공유 재질 안의 텍스처는 공유 재질과 함께 건너뛴다', () => {
    const tex = new Texture();
    const mat = new MeshBasicMaterial({ map: tex });
    markShared(mat);
    const spy = spyDispose(tex);
    disposeObject(new Mesh(new BoxGeometry(), mat));
    expect(spy).not.toHaveBeenCalled();
  });

  it('Object3D를 공유 표시하면 그 하위의 자원 전체가 공유가 된다', () => {
    const tex = new Texture();
    const geo = new BoxGeometry();
    const mat = new MeshStandardMaterial({ map: tex });
    const original = new Group();
    original.add(new Mesh(geo, mat));
    markShared(original);
    expect(isShared(geo)).toBe(true);
    expect(isShared(mat)).toBe(true);
    expect(isShared(tex)).toBe(true);

    // 복제본은 지오메트리·재질을 공유하므로 복제본을 지워도 원본 자원은 남는다
    const clone = original.clone();
    const spies = [geo, mat, tex].map(spyDispose);
    disposeObject(clone);
    for (const s of spies) expect(s).not.toHaveBeenCalled();
  });

  it('공유 재질을 clone()한 재질은 공유가 아니라서 해제된다', () => {
    const mat = new MeshStandardMaterial();
    markShared(mat);
    const own = mat.clone();
    const spy = spyDispose(own);
    disposeObject(new Mesh(new BoxGeometry(), own));
    expect(spy).toHaveBeenCalled();
  });

  it('unmarkShared 뒤에는 다시 해제 대상이 된다', () => {
    const geo = new BoxGeometry();
    const group = new Group();
    group.add(new Mesh(geo, new MeshBasicMaterial()));
    markShared(group);
    unmarkShared(group);
    const spy = spyDispose(geo);
    disposeObject(group);
    expect(spy).toHaveBeenCalled();
  });
});
