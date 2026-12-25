import { Mesh, MeshLambertMaterial, type BufferGeometry, type Object3D } from 'three';
import { ShapeKit } from '../../home/shapeKit';
import { markShared, unmarkShared } from '../../dispose';
import type { ResidentView } from '../avatars';

const SNOW = '#ffffff';
const COAL = '#2a2d38';
const TWIG = '#6b4a30';

/** 한 방: 가슴과 어깨에 붙은 눈(몸통 뼈 기준) */
const chestSnow = () =>
  new ShapeKit()
    .ball(SNOW, 0.1, [0.09, 0.3, 0.15], { seg: 7, scale: [1.2, 1, 0.6] })
    .ball(SNOW, 0.07, [0.0, 0.2, 0.17], { seg: 6, scale: [1, 1, 0.6] })
    .ball(SNOW, 0.09, [-0.2, 0.44, 0], { seg: 7, scale: [1.2, 0.7, 1.1] })
    .ball(SNOW, 0.08, [0.06, 0.32, -0.15], { seg: 6, scale: [1.2, 1, 0.6] })
    .build();

/** 두 방: 머리 위와 볼에도(머리 뼈 기준) */
const headSnow = () =>
  new ShapeKit()
    .ball(SNOW, 0.2, [0, 0.42, 0], { seg: 9, scale: [1.1, 0.5, 1.1] })
    .ball(SNOW, 0.09, [0.15, 0.4, 0.1], { seg: 7 })
    .ball(SNOW, 0.07, [-0.2, 0.2, 0.12], { seg: 6 })
    .build();

/** 세 방: 머리만 내놓은 눈사람 */
const frozenShell = () =>
  new ShapeKit()
    .ball(SNOW, 0.56, [0, 0.47, 0], { seg: 16 })
    .ball(SNOW, 0.42, [0, 1.02, 0], { seg: 14 })
    .ball(COAL, 0.04, [0, 1.12, 0.41], { seg: 6 })
    .ball(COAL, 0.04, [0, 0.97, 0.42], { seg: 6 })
    .cyl(TWIG, 0.018, 0.028, 0.5, [0.55, 0.95, 0], { seg: 5, rot: [0, 0, -1.1] })
    .cyl(TWIG, 0.018, 0.028, 0.5, [-0.55, 0.95, 0], { seg: 5, rot: [0, 0, 1.1] })
    .build();

interface Worn {
  chest: Mesh;
  head: Mesh;
  shell: Mesh;
}

export interface BodySnow {
  /** 그 주민의 몸에 쌓인 눈(0~3)과 눈사람 껍데기를 맞춘다. 매 프레임 불러도 된다 */
  sync(view: ResidentView, snowed: number, frozen: boolean): void;
  dispose(): void;
}

export function createBodySnow(): BodySnow {
  const material = new MeshLambertMaterial({ vertexColors: true });
  const geometries: Record<keyof Worn, BufferGeometry> = {
    chest: chestSnow(),
    head: headSnow(),
    shell: frozenShell(),
  };
  const shared = [material, ...Object.values(geometries)];
  // 주민 몸에 붙으므로 주민을 해제할 때 같이 풀리지 않게 한다
  markShared(...shared);
  const worn = new WeakMap<ResidentView, Worn>();

  const wear = (view: ResidentView): Worn => {
    const put = (geometry: BufferGeometry, on: Object3D) => {
      const mesh = new Mesh(geometry, material);
      mesh.name = 'BodySnow';
      on.add(mesh);
      return mesh;
    };
    const made = {
      chest: put(geometries.chest, view.bone('B_Spine') ?? view.root),
      head: put(geometries.head, view.bone('B_Head') ?? view.root),
      shell: put(geometries.shell, view.root),
    };
    worn.set(view, made);
    return made;
  };

  return {
    sync(view, snowed, frozen) {
      const on = worn.get(view) ?? (snowed > 0 || frozen ? wear(view) : null);
      if (!on) return;
      on.chest.visible = snowed >= 1 && !frozen;
      on.head.visible = snowed >= 2;
      on.shell.visible = frozen;
    },
    dispose() {
      unmarkShared(...shared);
      for (const r of shared) r.dispose();
    },
  };
}
