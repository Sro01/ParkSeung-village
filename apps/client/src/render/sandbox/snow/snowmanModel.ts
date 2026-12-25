import type { SNOWMAN_PARTS } from '@psv/shared';
import { type SnowmanLook, type SnowmanSlot } from '@psv/shared';
import { Color, IcosahedronGeometry, type BufferGeometry, type Vector3 } from 'three';
import { BLACK_CAT, ShapeKit } from '../../home/shapeKit';

const COAL = '#23252f';
const CARROT = '#ff8a2a';
const TWIG = '#6b4a30';
const RED = '#d92b36';
const GREEN = '#1f8f4e';
const CREAM = '#fff4dc';

/** 울퉁불퉁한 눈덩이 하나(반지름 r). 구르는 것이 보이게 얼룩을 넣는다 */
export function snowBall(k: ShapeKit, r: number, y: number): void {
  const g = new IcosahedronGeometry(1, 2);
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
type Build = (k: ShapeKit) => void;

const eyes = (k: ShapeKit) => {
  for (const s of [-1, 1]) k.ball(COAL, 0.12, [s * 0.34, 0.24, 0.88], { seg: 7 });
};
const nose = (k: ShapeKit) =>
  k.cyl(CARROT, 0, 0.11, 0.6, [0, -0.32, 1.2], { seg: 7, rot: [Math.PI / 2, 0, 0] });
/** 입꼬리가 올라가면(curve > 0) 웃는다 */
const mouth = (k: ShapeKit, curve: number) => {
  for (const i of [-2, -1, 0, 1, 2]) {
    const x = i * 0.15;
    const y = -0.42 + curve * (x * x);
    const z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
    k.add(new IcosahedronGeometry(0.065, 0).translate(x, y, z), COAL);
  }
};
/** 가는 네모 막대. at = 가운데 */
const stick = (k: ShapeKit, r: number, len: number, at: Vec3, rot: Vec3) =>
  k.within(at, rot, [1, 1, 1], () =>
    k.cyl(COAL, r, r, len, [0, -len / 2, 0], { seg: 4, flat: true, rot: [0, 0, Math.PI / 2] }),
  );
const scarf = (k: ShapeKit, main: string, tail: string) => {
  k.ring(main, 0.78, 0.17, [0, 0, 0], { seg: 14, scale: [1, 1.1, 1] });
  k.box(main, [0.3, 0.5, 0.12], [0.36, -0.6, 0.78], { r: 0.03, rot: [-0.25, 0.3, 0.1] });
  k.box(tail, [0.3, 0.2, 0.13], [0.39, -0.75, 0.83], { r: 0.03, rot: [-0.25, 0.3, 0.1] });
};
const bothSides = (k: ShapeKit, build: (s: 1 | -1) => void) => {
  build(1);
  build(-1);
};

/**
 * 꾸미기 모양. `SNOWMAN_PARTS`에 항목을 더하면 여기가 타입 오류로 알려 준다.
 * 자리는 부위마다 다르다: 얼굴·모자 = 머리 가운데(머리 반지름 1), 목도리 = 목(머리 반지름 1), 팔 = 몸통 가운데(몸통 반지름 1). 앞은 +z
 */
const PARTS: { [S in SnowmanSlot]: Record<PartOf<S>, Build> } = {
  face: {
    smile(k) {
      eyes(k);
      nose(k);
      mouth(k, 1.3);
    },
    cat(k) {
      bothSides(k, (s) => {
        k.ball(BLACK_CAT.eye, 0.2, [s * 0.36, 0.2, 0.83], { seg: 9, scale: [1, 1.1, 0.6] });
        k.ball(COAL, 0.1, [s * 0.36, 0.2, 0.94], { seg: 6, scale: [0.6, 1.5, 0.5] });
        for (const y of [-0.1, -0.26])
          stick(k, 0.03, 0.6, [s * 0.78, y, 0.72], [0, s * 0.6, s * (y + 0.18) * 1.6]);
      });
      k.ball(BLACK_CAT.nose, 0.1, [0, -0.08, 0.98], { seg: 7, scale: [1.3, 0.9, 0.7] });
      mouth(k, 1.6);
    },
    grumpy(k) {
      eyes(k);
      nose(k);
      mouth(k, -1.3);
      bothSides(k, (s) => stick(k, 0.06, 0.36, [s * 0.34, 0.46, 0.86], [0, 0, s * 0.45]));
    },
  },
  hat: {
    santa(k) {
      k.cyl(RED, 0.12, 0.78, 1.0, [0, 0.62, 0], { seg: 12, rot: [0, 0, -0.12] });
      k.cyl(RED, 0.05, 0.2, 0.5, [0.3, 1.38, 0], { seg: 8, rot: [0, 0, -1.5] });
      k.ball(CREAM, 0.17, [0.6, 1.55, 0], { seg: 8 });
      k.ring(CREAM, 0.76, 0.15, [0, 0.62, 0], { seg: 14 });
    },
    top(k) {
      k.cyl(COAL, 1.0, 1.0, 0.09, [0, 0.66, 0], { seg: 16 });
      k.cyl(COAL, 0.66, 0.6, 0.95, [0, 0.72, 0], { seg: 16 });
      k.cyl(RED, 0.635, 0.625, 0.2, [0, 0.78, 0], { seg: 16 });
    },
    catEars(k) {
      bothSides(k, (s) => {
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
      });
    },
    bucket(k) {
      k.cyl('#6f9fd0', 0.52, 0.76, 0.85, [0, 0.62, 0], { seg: 12, rot: [0.08, 0, 0.12] });
      k.ring('#dfe8f2', 0.76, 0.06, [0.04, 0.64, 0], { seg: 14, rot: [0.08, 0, 0.12] });
    },
  },
  scarf: {
    red: (k) => scarf(k, RED, CREAM),
    green: (k) => scarf(k, GREEN, CREAM),
    stripe(k) {
      scarf(k, CREAM, RED);
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        k.cyl(RED, 0.3, 0.3, 0.42, [Math.sin(a) * 0.79, -0.21, Math.cos(a) * 0.79], {
          seg: 4,
          flat: true,
          rot: [0, a, 0],
          scale: [0.45, 1, 1],
        });
      }
    },
  },
  arms: {
    twig(k) {
      bothSides(k, (s) => {
        k.cyl(TWIG, 0.035, 0.06, 1.2, [s * 1.25, -0.1, 0], { seg: 5, rot: [0, 0, -s * 1.0] });
        k.cyl(TWIG, 0.02, 0.035, 0.4, [s * 1.62, 0.55, 0], { seg: 5, rot: [0, 0, -s * 0.2] });
        k.cyl(TWIG, 0.02, 0.035, 0.35, [s * 1.75, 0.45, 0.08], { seg: 5, rot: [0.6, 0, -s * 1.3] });
      });
    },
    mitten(k) {
      bothSides(k, (s) => {
        k.cyl(TWIG, 0.045, 0.06, 0.9, [s * 1.15, -0.1, 0], { seg: 5, rot: [0, 0, -s * 1.0] });
        k.ball(RED, 0.27, [s * 1.62, 0.65, 0], { seg: 9, scale: [0.85, 1.15, 0.6] });
        k.ball(RED, 0.12, [s * 1.42, 0.6, 0.08], { seg: 6 });
        k.cyl(CREAM, 0.22, 0.22, 0.14, [s * 1.5, 0.36, 0], { seg: 8, rot: [0, 0, -s * 0.7] });
      });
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

/** 눈사람 하나를 드로우콜 하나로 그릴 지오메트리(발치 원점, 앞 +z) */
export function buildSnowman(balls: readonly number[], look: SnowmanLook): BufferGeometry {
  const k = new ShapeKit();
  const heights = tierHeights(balls);
  balls.forEach((r, i) => snowBall(k, r, heights[i] ?? 0));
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
    if (build) k.within([0, y, 0], [0, 0, 0], [r, r, r], () => build(k));
  }
  return k.build();
}
