import {
  BoxGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Texture,
  type Material,
} from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createBlocker } from './occlusion';
import {
  FADED_OPACITY,
  MAX_GHOSTS,
  createPropFader,
  instancePart,
  meshPart,
  type FadeTarget,
} from './propFader';

const FEET = { x: 0, y: 0, z: 0 };
/** 북쪽 카메라 → 원점. 가운데(z = -5)의 소품에 가린다 */
const BEHIND = { x: 0, y: 3, z: -10 };
const CLEAR = { x: 0, y: 3, z: 10 };

const boxAt = (z: number) =>
  createBlocker(new BoxGeometry(4, 4, 0.2), new Matrix4().makeTranslation(0, 2, z));

/** z = -1, -1.5, … 에 count개가 한 InstancedMesh로 늘어선 소품들 */
function row(count: number) {
  const root = new Group();
  const geometry = new BoxGeometry();
  const material = new MeshLambertMaterial({ vertexColors: true });
  const mesh = new InstancedMesh(geometry, material, count);
  root.add(mesh);
  const targets: FadeTarget[] = Array.from({ length: count }, (_, i) => {
    const z = -1 - i * 0.5;
    const m = new Matrix4().makeRotationY(0.3 + i).setPosition(0.1, 0.7, z);
    mesh.setMatrixAt(i, m);
    return { parent: root, blockers: [boxAt(z)], parts: [instancePart(mesh, i, m)] };
  });
  return { root, mesh, geometry, material, targets };
}

const ghostsIn = (root: Group) => {
  const out: Mesh[] = [];
  root.traverse((o) => {
    if (o.name === 'PropGhost') out.push(o as Mesh);
  });
  return out;
};
const colorOf = (g: Mesh) => g.material as Material;
const visibleGhost = (root: Group) => ghostsIn(root).filter((g) => colorOf(g).colorWrite);

describe('createPropFader', () => {
  it('가리면 원본을 숨기고 유령이 서서히 옅어졌다가, 벗어나면 원래 행렬이 정확히 돌아온다', () => {
    const { root, mesh, geometry, targets } = row(2);
    const before = Array.from(mesh.instanceMatrix.array);
    const fader = createPropFader([targets[1] as FadeTarget]);

    fader.update(16, BEHIND, FEET);
    expect(fader.ghostCount).toBe(1);
    const m = new Matrix4();
    mesh.getMatrixAt(1, m);
    expect(m.determinant()).toBe(0);
    expect(Array.from(mesh.instanceMatrix.array).slice(0, 16)).toEqual(before.slice(0, 16));
    const [ghost] = visibleGhost(root);
    expect(ghost?.geometry).toBe(geometry);
    expect(ghost && colorOf(ghost).opacity).toBeGreaterThan(0.8);
    fader.update(200, BEHIND, FEET);
    expect(ghost && colorOf(ghost).opacity).toBeCloseTo(FADED_OPACITY);

    fader.update(100, CLEAR, FEET);
    fader.update(100, CLEAR, FEET);
    expect(ghost && colorOf(ghost).opacity).toBeGreaterThan(FADED_OPACITY);
    expect(ghost && colorOf(ghost).opacity).toBeLessThan(1);
    fader.update(200, CLEAR, FEET);
    expect(fader.ghostCount).toBe(0);
    expect(ghostsIn(root)).toEqual([]);
    expect(Array.from(mesh.instanceMatrix.array)).toEqual(before);
  });

  it('vanishNear 소품은 카메라가 바짝 붙으면 안 보이고, 떨어지면 옅은 모습으로 돌아온다', () => {
    const { root, targets } = row(1);
    const fader = createPropFader([{ ...(targets[0] as FadeTarget), vanishNear: true }]);
    fader.update(300, { x: 0, y: 1, z: -3 }, FEET);
    expect(fader.ghostCount).toBe(1);
    expect(ghostsIn(root).some((g) => g.visible)).toBe(false);
    fader.update(300, BEHIND, FEET);
    expect(ghostsIn(root).every((g) => g.visible)).toBe(true);
    expect(visibleGhost(root).map((g) => colorOf(g).opacity)).toEqual([FADED_OPACITY]);
  });

  it('씅질이를 따라갈 때는 가리지 않아도 카메라에 바짝 다가온 소품을 미리 치운다', () => {
    const { root, targets } = row(1);
    const near = [{ ...(targets[0] as FadeTarget), vanishNear: true }];
    // 소품은 카메라 옆이라 몸을 가리지 않는다
    const eye = { x: 1.2, y: 1, z: 0 };
    const feet = { x: 8, y: 0, z: 0 };
    const person = createPropFader(near);
    person.update(300, eye, feet);
    expect(person.ghostCount).toBe(0);
    const cat = createPropFader(near, true);
    cat.update(300, eye, feet);
    expect(cat.ghostCount).toBe(1);
    expect(ghostsIn(root).some((g) => g.visible)).toBe(false);
  });

  it('100ms마다 판정한다', () => {
    const { targets } = row(1);
    const fader = createPropFader(targets);
    fader.update(16, CLEAR, FEET);
    fader.update(50, BEHIND, FEET);
    expect(fader.ghostCount).toBe(0);
    fader.update(50, BEHIND, FEET);
    expect(fader.ghostCount).toBe(1);
  });

  it('한 번만 비켰다가 다시 가리면 옅은 채로 두고, 두 번 이어서 비키면 되돌리기 시작한다', () => {
    const { root, targets } = row(1);
    const fader = createPropFader(targets);
    fader.update(200, BEHIND, FEET);
    const opacity = () => visibleGhost(root).map((g) => colorOf(g).opacity);
    for (let i = 0; i < 6; i++) {
      fader.update(100, i % 2 ? BEHIND : CLEAR, FEET);
      expect(opacity()).toEqual([FADED_OPACITY]);
    }
    fader.update(100, CLEAR, FEET);
    fader.update(100, CLEAR, FEET);
    expect(opacity()[0]).toBeGreaterThan(FADED_OPACITY);
  });

  it('여러 번 들락날락해도 재질을 더 만들지 않고, 상한을 넘는 소품은 불투명한 채로 둔다', () => {
    const { root, mesh, material, targets } = row(MAX_GHOSTS + 3);
    const before = Array.from(mesh.instanceMatrix.array);
    const clone = vi.spyOn(material, 'clone');
    const fader = createPropFader(targets);
    for (let i = 0; i < 20; i++) {
      fader.update(200, BEHIND, FEET);
      expect(fader.ghostCount).toBe(MAX_GHOSTS);
      fader.update(200, CLEAR, FEET);
      fader.update(200, CLEAR, FEET);
      expect(fader.ghostCount).toBe(0);
    }
    // 자리마다 색 재질 하나 + 모두가 같이 쓰는 깊이 재질 하나
    expect(clone).toHaveBeenCalledTimes(MAX_GHOSTS + 1);
    expect(ghostsIn(root)).toEqual([]);
    expect(Array.from(mesh.instanceMatrix.array)).toEqual(before);
  });

  it('카메라를 연출이 쥐면(eye = null) 모두 되돌린다', () => {
    const { mesh, targets } = row(3);
    const before = Array.from(mesh.instanceMatrix.array);
    const fader = createPropFader(targets);
    fader.update(200, BEHIND, FEET);
    fader.update(200, null, FEET);
    expect(fader.ghostCount).toBe(0);
    expect(Array.from(mesh.instanceMatrix.array)).toEqual(before);
  });

  it('숨겨진 장식은 가리는 것으로 보지 않고, 반투명한 동안 숨겨져도 유령이 남지 않는다', () => {
    const deco = new Group();
    const body = new Mesh(new BoxGeometry(), new MeshLambertMaterial());
    deco.add(body);
    deco.visible = false;
    const fader = createPropFader([
      { parent: deco, blockers: [boxAt(-5)], parts: [meshPart(body, false)] },
    ]);
    fader.update(200, BEHIND, FEET);
    expect(fader.ghostCount).toBe(0);

    deco.visible = true;
    fader.update(200, BEHIND, FEET);
    expect(fader.ghostCount).toBe(1);
    expect(body.visible).toBe(false);
    // 유령은 장식 아래에 붙어 크기 연출과 숨김을 그대로 따른다
    expect(ghostsIn(deco).every((g) => g.parent === deco)).toBe(true);

    deco.visible = false;
    fader.update(200, BEHIND, FEET);
    fader.update(200, BEHIND, FEET);
    expect(fader.ghostCount).toBe(0);
    expect(body.visible).toBe(true);
  });

  it('깊이를 먼저 그려 안쪽 면이 비치지 않게 하고, 글자 면은 몸통보다 먼저 그린다', () => {
    const { root, targets, mesh } = row(1);
    const face = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map: new Texture() }));
    root.add(face);
    const [target] = targets;
    if (!target) throw new Error('소품이 없다');
    const fader = createPropFader([{ ...target, parts: [...target.parts, meshPart(face, true)] }]);
    fader.update(200, BEHIND, FEET);
    const body = ghostsIn(root).filter((g) => g.geometry === mesh.geometry);
    expect(body.map((g) => colorOf(g).colorWrite)).toEqual([false, true]);
    expect(body[0]?.id).toBeLessThan(body[1]?.id ?? 0);
    expect(body.every((g) => colorOf(g).transparent)).toBe(true);
    const sign = ghostsIn(root).find((g) => g.geometry === face.geometry);
    expect(sign?.renderOrder).toBeLessThan(body[0]?.renderOrder ?? 0);
    expect((sign?.material as MeshBasicMaterial).map).toBe(face.material.map);
  });

  it('dispose하면 유령 재질만 해제하고 원본·지오메트리·텍스처는 남긴다', () => {
    const { root, mesh, geometry, material, targets } = row(2);
    const before = Array.from(mesh.instanceMatrix.array);
    const fader = createPropFader(targets);
    fader.update(200, BEHIND, FEET);
    const materials = new Set(ghostsIn(root).map(colorOf));
    expect(materials.size).toBe(3);
    const freed = [...materials].map((m) => vi.spyOn(m, 'dispose'));
    const kept = [vi.spyOn(geometry, 'dispose'), vi.spyOn(material, 'dispose')];
    fader.dispose();
    for (const f of freed) expect(f).toHaveBeenCalledTimes(1);
    for (const k of kept) expect(k).not.toHaveBeenCalled();
    expect(ghostsIn(root)).toEqual([]);
    expect(Array.from(mesh.instanceMatrix.array)).toEqual(before);
  });
});
