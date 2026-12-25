import type { SNOWMAN_PARTS } from '@psv/shared';
import { type SnowmanLook, type SnowmanSlot } from '@psv/shared';
import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  Euler,
  IcosahedronGeometry,
  Matrix4,
  OctahedronGeometry,
  Quaternion,
  TetrahedronGeometry,
  TorusGeometry,
  Vector3,
  type BufferGeometry,
} from 'three';
import { BLACK_CAT, ShapeKit } from '../../home/shapeKit';

const COAL = '#23252f';
const CARROT = '#ff8a2a';
const TWIG = '#6b4a30';
const RED = '#d92b36';
const GREEN = '#1f8f4e';
const CREAM = '#fff4dc';

/** 곁에서 보는 모양으로 그리는 가까운 눈사람 수. 나머지는 단순한 모양이라 가득 차도 맵 예산 안이다 */
export const FINE_SNOWMEN = 2;

/** 울퉁불퉁한 눈덩이 하나(반지름 r). 구르는 것이 보이게 얼룩을 넣는다. detail = 면을 나누는 정도 */
export function snowBall(k: ShapeKit, r: number, y: number, detail = 2): void {
  const g = new IcosahedronGeometry(1, detail);
  const pos = g.getAttribute('position');
  const lump = (x: number, yy: number, z: number) =>
    Math.sin(x * 3.1 + yy * 1.7) * Math.sin(yy * 2.9 - z * 2.3) * Math.sin(z * 3.3 + x);
  for (let i = 0; i < pos.count; i++) {
    const [x, yy, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    const s = r * (1 + lump(x, yy, z) * 0.045);
    pos.setXYZ(i, x * s, yy * s + y, z * s);
  }
  g.computeVertexNormals();
  const light = new Color('#ffffff');
  const shade = new Color('#cbdcf2');
  const c = new Color();
  k.add(g, (p: Vector3) => {
    const spots = 0.35 + 0.65 * lump((p.x / r) * 1.7, ((p.y - y) / r) * 1.7, (p.z / r) * 1.7);
    return c.copy(light).lerp(shade, Math.min(1, Math.max(0, spots)));
  });
}

type PartOf<S extends SnowmanSlot> = Exclude<(typeof SNOWMAN_PARTS)[S][number]['id'], ''>;
type Vec3 = readonly [number, number, number];
/** fine = 바로 곁에서 보는 모양, 아니면 멀리서 보는 단순한 모양 */
type Build = (k: ShapeKit, fine: boolean) => void;

// 눈사람 열여섯이 한꺼번에 서므로 ShapeKit의 매끈한 도형 대신 면 수를 아낀 도형을 쓴다
const put = (
  k: ShapeKit,
  g: BufferGeometry,
  color: string,
  at: Vec3,
  rot: Vec3 = [0, 0, 0],
  scale: Vec3 = [1, 1, 1],
) =>
  k.add(
    g.applyMatrix4(
      new Matrix4().compose(
        new Vector3(...at),
        new Quaternion().setFromEuler(new Euler(...rot)),
        new Vector3(...scale),
      ),
    ),
    color,
  );
/** 작은 알갱이(8면) */
const bead = (k: ShapeKit, color: string, r: number, at: Vec3, scale?: Vec3) =>
  put(k, new OctahedronGeometry(r, 0), color, at, undefined, scale);
/** 손에 잡히는 크기의 공(가까이 32면, 멀리 8면) */
const puff = (k: ShapeKit, fine: boolean, color: string, r: number, at: Vec3, scale?: Vec3) =>
  put(k, new OctahedronGeometry(r, fine ? 1 : 0), color, at, undefined, scale);
/** 밑면이 가려지는 뿔·통. at = 가운데 */
const tube = (
  k: ShapeKit,
  color: string,
  [top, bottom, h]: Vec3,
  seg: number,
  at: Vec3,
  rot?: Vec3,
  scale?: Vec3,
) => put(k, new CylinderGeometry(top, bottom, h, seg, 1, true), color, at, rot, scale);
/** 앞(+z)으로 볼록한 눈알 */
const lens = (k: ShapeKit, color: string, r: number, seg: number, at: Vec3, tall: number) =>
  tube(k, color, [0, r, r * 0.55], seg, at, [Math.PI / 2, 0, 0], [1, 1, tall]);
const bar = (k: ShapeKit, color: string, size: Vec3, at: Vec3, rot?: Vec3) =>
  put(k, new BoxGeometry(...size), color, at, rot);
/** 머리나 목에 두르는 도톰한 띠. 멀리서는 납작한 띠로 충분하다 */
const band = (fine: boolean, radius: number, tube: number, around: number): BufferGeometry =>
  fine
    ? new TorusGeometry(radius, tube, 4, around).rotateX(Math.PI / 2)
    : new CylinderGeometry(radius + tube * 0.8, radius + tube * 0.8, tube * 1.8, around, 1, true);
const SIDES = [-1, 1] as const;

const eyes = (k: ShapeKit, fine: boolean) => {
  for (const s of SIDES) puff(k, fine, COAL, 0.12, [s * 0.34, 0.24, 0.88]);
};
const nose = (k: ShapeKit, fine: boolean) =>
  tube(k, CARROT, [0, 0.11, 0.6], fine ? 7 : 4, [0, -0.02, 1.2], [Math.PI / 2, 0, 0]);
/** 입꼬리가 올라가면(curve > 0) 웃는다 */
const mouth = (k: ShapeKit, fine: boolean, curve: number) => {
  for (const i of fine ? [-2, -1, 0, 1, 2] : [-2, 0, 2]) {
    const x = i * 0.15;
    const y = -0.42 + curve * (x * x);
    bead(k, COAL, fine ? 0.07 : 0.09, [x, y, Math.sqrt(Math.max(0, 1 - x * x - y * y))]);
  }
};
/** 목도리. 두 색을 번갈아 두르면 줄무늬다 */
const scarf = (k: ShapeKit, fine: boolean, main: string, tail: string, stripe = main) => {
  const around = fine ? 14 : 8;
  const ring = band(fine, 0.78, 0.17, around).scale(1, 1.1, 1);
  const colors = [new Color(main), new Color(stripe)] as const;
  let corner = 0;
  // 고리의 면은 둘레를 따라 네모(꼭짓점 여섯)씩 이어진다
  k.add(ring, () => colors[(Math.floor(corner++ / 6) % around) % 2 === 0 ? 0 : 1]);
  const rot = [-0.25, 0.3, 0.1] as const;
  bar(k, main, [0.3, 0.5, 0.12], [0.36, -0.35, 0.78], rot);
  if (fine) bar(k, tail, [0.31, 0.2, 0.14], [0.39, -0.65, 0.83], rot);
};

/**
 * 꾸미기 모양. `SNOWMAN_PARTS`에 항목을 더하면 여기가 타입 오류로 알려 준다.
 * 자리는 부위마다 다르다: 얼굴·모자 = 머리 가운데(머리 반지름 1), 목도리 = 목(머리 반지름 1), 팔 = 몸통 가운데(몸통 반지름 1). 앞은 +z
 */
const PARTS: { [S in SnowmanSlot]: Record<PartOf<S>, Build> } = {
  face: {
    smile(k, fine) {
      eyes(k, fine);
      nose(k, fine);
      mouth(k, fine, 1.3);
    },
    cat(k, fine) {
      for (const s of SIDES) {
        lens(k, BLACK_CAT.eye, 0.22, fine ? 10 : 6, [s * 0.36, 0.2, 0.93], 1.1);
        lens(k, COAL, 0.1, fine ? 6 : 4, [s * 0.36, 0.2, 1.0], 1.6);
        for (const y of fine ? [-0.1, -0.26] : [-0.18])
          bar(k, COAL, [0.6, 0.05, 0.05], [s * 0.78, y, 0.72], [0, s * 0.6, s * (y + 0.18) * 1.6]);
      }
      bead(k, BLACK_CAT.nose, 0.12, [0, -0.08, 1], [1.3, 0.9, 0.7]);
      if (fine) mouth(k, fine, 1.6);
    },
    grumpy(k, fine) {
      eyes(k, fine);
      nose(k, fine);
      mouth(k, fine, -1.3);
      for (const s of SIDES) {
        const at = [s * 0.34, 0.46, 0.88] as const;
        if (fine) bar(k, COAL, [0.36, 0.09, 0.09], at, [0, 0, s * 0.45]);
        else put(k, new TetrahedronGeometry(0.2), COAL, at, [0, 0, s * 0.45], [1.3, 0.4, 0.6]);
      }
    },
  },
  hat: {
    santa(k, fine) {
      tube(k, RED, [0.12, 0.78, 1.0], fine ? 10 : 6, [0, 1.12, 0], [0, 0, -0.12]);
      tube(k, RED, [0.05, 0.2, 0.5], fine ? 6 : 4, [0.3, 1.63, 0], [0, 0, -1.5]);
      puff(k, fine, CREAM, 0.18, [0.6, 1.55, 0]);
      put(k, band(fine, 0.76, 0.15, fine ? 12 : 7), CREAM, [0, 0.62, 0]);
    },
    top(k, fine) {
      const seg = fine ? 14 : 6;
      put(k, new CylinderGeometry(1, 1, 0.09, seg), COAL, [0, 0.7, 0]);
      put(k, new CylinderGeometry(0.66, 0.6, 0.95, seg), COAL, [0, 1.2, 0]);
      tube(k, RED, [0.64, 0.63, 0.2], seg, [0, 0.88, 0]);
    },
    catEars(k) {
      for (const s of SIDES) {
        const rot = [0, 0, -s * 0.3] as const;
        k.cyl(BLACK_CAT.fur, 0, 0.4, 0.8, [s * 0.5, 0.66, 0], {
          seg: 4,
          flat: true,
          rot,
          scale: [1, 1, 0.6],
        });
        k.cyl(BLACK_CAT.inner, 0, 0.24, 0.52, [s * 0.5, 0.7, 0.14], {
          seg: 4,
          flat: true,
          rot,
          scale: [1, 1, 0.45],
        });
      }
    },
    bucket(k, fine) {
      const seg = fine ? 12 : 7;
      const rot = [0.08, 0, 0.12] as const;
      put(k, new CylinderGeometry(0.52, 0.76, 0.85, seg), '#6f9fd0', [0, 1.05, 0], rot);
      put(k, band(fine, 0.76, 0.07, seg), '#dfe8f2', [0.04, 0.64, 0], rot);
    },
  },
  scarf: {
    red: (k, fine) => scarf(k, fine, RED, CREAM),
    green: (k, fine) => scarf(k, fine, GREEN, CREAM),
    stripe: (k, fine) => scarf(k, fine, CREAM, RED, RED),
  },
  arms: {
    twig(k, fine) {
      const seg = fine ? 5 : 3;
      for (const s of SIDES) {
        tube(k, TWIG, [0.035, 0.06, 1.2], seg, [s * 1.25, 0.5, 0], [0, 0, -s * 1.0]);
        tube(k, TWIG, [0.02, 0.035, 0.4], seg, [s * 1.62, 0.75, 0], [0, 0, -s * 0.2]);
        if (fine)
          tube(k, TWIG, [0.02, 0.035, 0.35], seg, [s * 1.75, 0.62, 0.08], [0.6, 0, -s * 1.3]);
      }
    },
    mitten(k, fine) {
      for (const s of SIDES) {
        tube(k, TWIG, [0.045, 0.06, 0.9], fine ? 5 : 3, [s * 1.15, 0.35, 0], [0, 0, -s * 1.0]);
        puff(k, fine, RED, 0.29, [s * 1.62, 0.65, 0], [0.85, 1.15, 0.6]);
        if (!fine) continue;
        bead(k, RED, 0.14, [s * 1.42, 0.6, 0.08]);
        tube(k, CREAM, [0.22, 0.22, 0.14], 6, [s * 1.5, 0.43, 0], [0, 0, -s * 0.7]);
      }
    },
  },
};

// 윗단이 아랫단에 살짝 파묻혀 얹힌다
const SINK = 0.22;

/** 단마다 가운데 높이(발치 기준) */
export function tierHeights(balls: readonly number[]): number[] {
  let top = 0;
  return balls.map((r, i) => {
    const y = top + r * (i === 0 ? 0.94 : 1 - SINK);
    top = y + r;
    return y;
  });
}

/** 눈사람 하나의 지오메트리(발치 원점, 앞 +z). fine = 바로 곁에서 보는 모양 */
export function buildSnowman(
  balls: readonly number[],
  look: SnowmanLook,
  fine: boolean,
): BufferGeometry {
  const k = new ShapeKit();
  const heights = tierHeights(balls);
  balls.forEach((r, i) => snowBall(k, r, heights[i] ?? 0, fine ? 2 : 1));
  const head = balls.length - 1;
  const headR = balls[head] ?? 0;
  const headY = heights[head] ?? 0;
  const body = Math.max(0, head - 1);
  const bodyR = balls[body] ?? 0;
  const at: Record<SnowmanSlot, { y: number; r: number }> = {
    face: { y: headY, r: headR },
    hat: { y: headY, r: headR },
    scarf: { y: headY - headR * 0.72, r: headR },
    arms: { y: heights[body] ?? 0, r: bodyR },
  };
  for (const slot of Object.keys(PARTS) as SnowmanSlot[]) {
    // 모르는 id(새 서버의 항목)는 그리지 않는다
    const build = (PARTS[slot] as Partial<Record<string, Build>>)[look[slot]];
    const { y, r } = at[slot];
    if (build) k.within([0, y, 0], [0, 0, 0], [r, r, r], () => build(k, fine));
  }
  return k.build();
}
