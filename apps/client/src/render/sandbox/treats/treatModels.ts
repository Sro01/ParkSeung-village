import {
  BoxGeometry,
  BufferAttribute,
  Color,
  ConeGeometry,
  CylinderGeometry,
  IcosahedronGeometry,
  LatheGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  type BufferGeometry,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const STICK_LENGTH = 0.85;
/** 손 뒤로 나온 꼬치 길이 */
export const STICK_BACK = 0.1;
export const MUG_RIM_Y = 0.145;

function painted(geometry: BufferGeometry, hex: string): BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  if (g !== geometry) geometry.dispose();
  const { r, g: green, b } = new Color(hex);
  const n = g.getAttribute('position').count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) colors.set([r, green, b], i * 3);
  g.setAttribute('color', new BufferAttribute(colors, 3));
  return g;
}

function merged(parts: BufferGeometry[]): BufferGeometry {
  const g = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return g;
}

const lathe = (points: readonly (readonly [number, number])[], segments: number) =>
  new LatheGeometry(
    points.map(([x, y]) => new Vector2(x, y)),
    segments,
  );

/** 손이 원점, 끝이 +z */
export const stickGeometry = () =>
  new CylinderGeometry(0.009, 0.013, STICK_LENGTH + STICK_BACK, 5, 1)
    .rotateX(Math.PI / 2)
    .translate(0, 0, (STICK_LENGTH - STICK_BACK) / 2);

/** 가운데가 원점, 꼬치가 z축을 따라 지난다 */
export const marshmallowGeometry = () =>
  lathe(
    [
      [0, -0.075],
      [0.052, -0.075],
      [0.069, -0.054],
      [0.072, 0],
      [0.069, 0.054],
      [0.052, 0.075],
      [0, 0.075],
    ],
    10,
  ).rotateX(Math.PI / 2);

export const mugGeometry = () =>
  merged([
    painted(
      lathe(
        [
          [0, 0],
          [0.07, 0],
          [0.078, 0.014],
          [0.08, MUG_RIM_Y],
          [0.068, MUG_RIM_Y],
          [0.064, 0.02],
          [0, 0.02],
        ],
        12,
      ),
      '#d8343c',
    ),
    painted(
      new CylinderGeometry(0.0815, 0.0812, 0.034, 12, 1, true).translate(0, 0.075, 0),
      '#fff6e8',
    ),
    // 손잡이는 잡은 손 쪽(+x)
    painted(
      new TorusGeometry(0.042, 0.012, 5, 8, Math.PI)
        .rotateZ(-Math.PI / 2)
        .translate(0.078, 0.075, 0),
      '#d8343c',
    ),
  ]);

/** 핫초코 윗면이 y = 0. 그 위로 휘핑크림과 꼬마 마시멜로가 올라온다 */
export const toppingGeometry = () => {
  const cream = (r: number, y: number, x = 0, z = 0) =>
    painted(new SphereGeometry(r, 8, 5).scale(1, 0.62, 1).translate(x, y, z), '#fff8ec');
  const bit = (x: number, y: number, z: number, turn: number, hex: string) =>
    painted(
      new BoxGeometry(0.024, 0.024, 0.024).rotateY(turn).rotateX(turn).translate(x, y, z),
      hex,
    );
  return merged([
    painted(new CylinderGeometry(0.067, 0.067, 0.01, 12).translate(0, -0.005, 0), '#6b3b22'),
    cream(0.05, 0.008),
    cream(0.036, 0.034),
    cream(0.02, 0.056),
    bit(0.04, 0.03, 0.022, 0.5, '#ffc4d4'),
    bit(-0.034, 0.032, 0.03, 1.1, '#ffffff'),
    bit(-0.008, 0.036, -0.042, 0.8, '#ffc4d4'),
  ]);
};

export const puffGeometry = () => new IcosahedronGeometry(1, 0);

/** 마시멜로에 붙은 불. 밑면이 원점 */
export const flameGeometry = () =>
  merged([
    painted(new ConeGeometry(0.055, 0.17, 6).translate(0, 0.085, 0), '#ff8a2b'),
    painted(new ConeGeometry(0.03, 0.1, 6).translate(0, 0.05, 0.028), '#ffe07a'),
  ]);
