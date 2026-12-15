import {
  BufferGeometry,
  InstancedMesh,
  Material,
  Object3D,
  Scene,
  ShaderMaterial,
  SkinnedMesh,
  Texture,
} from 'three';

type Resource = BufferGeometry | Material | Texture;

// userData 표시는 clone()으로 복사되어 복제 재질까지 공유로 오인하므로 객체 자체를 기억한다
const shared = new WeakSet<Resource>();

function materialsOf(obj: Object3D): Material[] {
  const m: unknown = (obj as Object3D & { material?: unknown }).material;
  if (Array.isArray(m)) return m.filter((x): x is Material => x instanceof Material);
  return m instanceof Material ? [m] : [];
}

function geometryOf(obj: Object3D): BufferGeometry | null {
  const g: unknown = (obj as Object3D & { geometry?: unknown }).geometry;
  return g instanceof BufferGeometry ? g : null;
}

function texturesOf(material: Material): Texture[] {
  const found: Texture[] = [];
  for (const value of Object.values(material)) {
    if (value instanceof Texture) found.push(value);
  }
  if (material instanceof ShaderMaterial) {
    for (const uniform of Object.values(material.uniforms)) {
      if (uniform.value instanceof Texture) found.push(uniform.value);
    }
  }
  return found;
}

function forEachResource(item: Resource | Object3D, fn: (r: Resource) => void): void {
  if (item instanceof Object3D) {
    item.traverse((o) => {
      const geo = geometryOf(o);
      if (geo) fn(geo);
      for (const m of materialsOf(o)) forEachResource(m, fn);
    });
    return;
  }
  fn(item);
  if (item instanceof Material) for (const t of texturesOf(item)) fn(t);
}

/** 캐시된 glb 원본·공용 블롭처럼 여러 곳이 같이 쓰는 자원을 disposeObject가 건너뛰게 한다. Object3D를 주면 하위 자원 전체. */
export function markShared(...items: (Resource | Object3D)[]): void {
  for (const item of items) forEachResource(item, (r) => shared.add(r));
}

export function unmarkShared(...items: (Resource | Object3D)[]): void {
  for (const item of items) forEachResource(item, (r) => shared.delete(r));
}

export function isShared(resource: Resource): boolean {
  return shared.has(resource);
}

/** 하위 전체의 지오메트리·재질·텍스처를 해제하고 부모에서 떼어 낸다. 공유 표시된 자원은 건너뛴다. */
export function disposeObject(obj: Object3D): void {
  const done = new Set<Resource>();
  const release = (r: Resource) => {
    if (shared.has(r) || done.has(r)) return;
    done.add(r);
    r.dispose();
  };

  obj.traverse((o) => {
    const geo = geometryOf(o);
    if (geo) release(geo);
    for (const m of materialsOf(o)) {
      if (shared.has(m)) continue;
      for (const t of texturesOf(m)) release(t);
      release(m);
    }
    if (o instanceof SkinnedMesh) o.skeleton.dispose();
    if (o instanceof InstancedMesh) o.dispose();
    if (o instanceof Scene) {
      if (o.background instanceof Texture) release(o.background);
      if (o.environment instanceof Texture) release(o.environment);
    }
  });
  obj.removeFromParent();
}
