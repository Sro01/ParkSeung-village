import type { BufferGeometry } from 'three';
import {
  BufferAttribute,
  Color,
  CylinderGeometry,
  Euler,
  Matrix4,
  Quaternion,
  ShapeGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  type Shape,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

type Vec3 = readonly [number, number, number];

interface BoxOptions {
  /** 모서리 둥글기(m) */
  r?: number;
  rot?: Vec3;
}

interface RoundOptions {
  seg?: number;
  rot?: Vec3;
  scale?: Vec3;
  /** 각진 면(사각뿔대·귀처럼 모서리가 서야 하는 것) */
  flat?: boolean;
}

/** 색칠한 기본 도형을 모아 버텍스 컬러 지오메트리 하나로 합친다 */
export class ShapeKit {
  private parts: BufferGeometry[] = [];

  /** 이미 자리 잡은 지오메트리를 한 색으로 더한다 */
  add(geometry: BufferGeometry, color: string | ((p: Vector3) => Color)): this {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    if (g !== geometry) geometry.dispose();
    g.deleteAttribute('uv');
    const pos = g.getAttribute('position');
    const col = new Float32Array(pos.count * 3);
    const flat = typeof color === 'string' ? new Color(color) : null;
    const p = new Vector3();
    for (let i = 0; i < pos.count; i++) {
      const c = flat ?? (color as (p: Vector3) => Color)(p.fromBufferAttribute(pos, i));
      c.toArray(col, i * 3);
    }
    g.setAttribute('color', new BufferAttribute(col, 3));
    this.parts.push(g);
    return this;
  }

  /** at = 밑면 가운데(회전은 상자 가운데 기준) */
  box(color: string, size: Vec3, at: Vec3, { r = 0.02, rot }: BoxOptions = {}): this {
    const [w, h, d] = size;
    const radius = Math.min(r, w * 0.49, h * 0.49, d * 0.49);
    const g = new RoundedBoxGeometry(w, h, d, radius > 0.04 ? 3 : 1, radius);
    return this.add(place(g, [at[0], at[1] + h / 2, at[2]], rot), color);
  }

  /** at = 밑면 가운데 */
  cyl(color: string, top: number, bottom: number, h: number, at: Vec3, o: RoundOptions = {}): this {
    let g: BufferGeometry = new CylinderGeometry(top, bottom, h, o.seg ?? 20);
    // 사각기둥은 면이 축에 나란하게
    if (o.seg === 4) g.rotateY(Math.PI / 4);
    if (o.flat) {
      const indexed = g;
      g = indexed.toNonIndexed();
      indexed.dispose();
      g.computeVertexNormals();
    }
    return this.add(place(g, [at[0], at[1] + h / 2, at[2]], o.rot, o.scale), color);
  }

  /** at = 공 가운데 */
  ball(color: string, r: number, at: Vec3, o: RoundOptions = {}): this {
    const seg = o.seg ?? 14;
    const g = new SphereGeometry(r, seg, Math.max(6, Math.round(seg * 0.7)));
    return this.add(place(g, at, o.rot, o.scale), color);
  }

  /** 눕힌 고리. at = 고리 가운데 */
  ring(color: string, radius: number, tube: number, at: Vec3, o: RoundOptions = {}): this {
    const g = new TorusGeometry(radius, tube, 8, o.seg ?? 24);
    g.rotateX(Math.PI / 2);
    return this.add(place(g, at, o.rot, o.scale), color);
  }

  /** +z를 보는 납작한 모양 */
  shape(color: string, shape: Shape, at: Vec3, rot?: Vec3): this {
    return this.add(place(new ShapeGeometry(shape, 16), at, rot), color);
  }

  /** fn 안에서 더한 도형들을 한꺼번에 옮기고 돌리고 늘인다 */
  within(at: Vec3, rot: Vec3, scale: Vec3, fn: () => void): this {
    const from = this.parts.length;
    fn();
    for (const g of this.parts.slice(from)) place(g, at, rot, scale);
    return this;
  }

  /** gain: 색 밝기 배율. bake: 조명 없는 재질용으로 면 방향 음영을 색에 굽는다 */
  build({ gain = 1, bake = false } = {}): BufferGeometry {
    const merged = mergeGeometries(this.parts);
    for (const g of this.parts) g.dispose();
    this.parts = [];
    const col = merged.getAttribute('color');
    const nor = merged.getAttribute('normal');
    for (let i = 0; i < col.count; i++) {
      const shade = bake
        ? 0.86 + 0.14 * nor.getY(i) - 0.1 * Math.abs(nor.getX(i)) + 0.08 * Math.max(0, nor.getZ(i))
        : 1;
      const k = gain * shade;
      col.setXYZ(i, col.getX(i) * k, col.getY(i) * k, col.getZ(i) * k);
    }
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    return merged;
  }
}

function place(g: BufferGeometry, at: Vec3, rot: Vec3 = [0, 0, 0], scale: Vec3 = [1, 1, 1]) {
  return g.applyMatrix4(
    new Matrix4().compose(
      new Vector3(...at),
      new Quaternion().setFromEuler(new Euler(...rot)),
      new Vector3(...scale),
    ),
  );
}

export interface CatFaceColors {
  fur: string;
  inner: string;
  eye: string;
  nose: string;
  whisker: string;
}

export const BLACK_CAT: CatFaceColors = {
  fur: '#25232b',
  inner: '#8d6f86',
  eye: '#8dff5a',
  nose: '#e58fa5',
  whisker: '#ffffff',
};

/** 씅질이 얼굴: 크고 뾰족한 귀, 초록 눈, 흰 수염. r = 머리 반지름, 앞 +z */
export function addCatFace(k: ShapeKit, at: Vec3, r: number, c: CatFaceColors, depth = 1): void {
  k.within(at, [0, 0, 0], [r, r, r * depth], () => {
    k.ball(c.fur, 1, [0, 0, 0], { scale: [1, 0.88, 0.9], seg: 18 });
    for (const s of [-1, 1]) {
      const rot = [0, 0, -s * 0.24] as const;
      k.cyl(c.fur, 0, 0.62, 1.15, [s * 0.62, 0.45, 0], {
        seg: 4,
        flat: true,
        rot,
        scale: [1, 1, 0.6],
      });
      k.cyl(c.inner, 0, 0.36, 0.75, [s * 0.62, 0.55, 0.2], {
        seg: 4,
        flat: true,
        rot,
        scale: [1, 1, 0.45],
      });
      k.ball(c.eye, 0.25, [s * 0.4, 0.08, 0.76], { scale: [1, 1.05, 0.5] });
      k.ball(c.fur, 0.13, [s * 0.38, 0.08, 0.86], { scale: [0.65, 1.3, 0.5], seg: 8 });
      for (const y of [-0.14, -0.3])
        k.box(c.whisker, [0.8, 0.045, 0.045], [s * 0.85, y - 0.05, 0.72], {
          r: 0,
          rot: [0, s * 0.35, s * (y + 0.24) * 1.6],
        });
    }
    k.ball(c.nose, 0.1, [0, -0.2, 0.9], { scale: [1.2, 0.8, 0.6], seg: 8 });
  });
}
