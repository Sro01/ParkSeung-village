import {
  BufferAttribute,
  BufferGeometry,
  Points,
  ShaderMaterial,
  Vector2,
  Vector3,
  type Camera,
} from 'three';
import { captureZoom } from '../../pipeline';
import type { QualityTier } from '../../quality';

/** 품질 단계별 눈송이 수 */
export const FLAKES: Readonly<Record<QualityTier, number>> = {
  bare: 150,
  low: 400,
  mid: 750,
  high: 1200,
};

// 카메라 뒤와 땅속에서 눈송이를 낭비하지 않게 상자를 보는 쪽으로 밀고 땅 위로 올린다
const AHEAD_M = 8;
const LOWEST_MIDDLE_M = 4.8;

const VERTEX = /* glsl */ `
attribute vec4 trait;
uniform float seconds;
uniform vec3 middle;
uniform float viewHeight;
uniform float zoom;
varying float vShown;
const vec3 BOX = vec3( 24.0, 11.0, 24.0 );
void main() {
  // 카메라 둘레 상자 안에서 감아 돌려, 어디로 걸어도 같은 수로 채운다
  vec3 at = position * BOX;
  at.y -= seconds * trait.x;
  float sway = seconds * trait.y + trait.z * 6.2832;
  at.xz += vec2( seconds * 0.35 + sin( sway ) * 0.45, cos( sway * 0.8 ) * 0.4 );
  vec3 off = mod( at - middle, BOX ) - BOX * 0.5;
  vec4 mv = viewMatrix * vec4( middle + off, 1.0 );
  gl_Position = projectionMatrix * mv;
  float far = max( 0.01, - mv.z );
  // 화면 화소로 잰다. 더 크게 읽는 사진에서도 화면과 같은 크기와 진하기가 된다
  float px = trait.w * projectionMatrix[ 1 ][ 1 ] * viewHeight * 0.5 / far / zoom;
  // 두 화소보다 작으면 반짝거리므로 크기를 붙잡고 그만큼 옅게 한다
  gl_PointSize = clamp( px, 2.0, 14.0 ) * zoom;
  vec3 edge = 1.0 - smoothstep( vec3( 0.75 ), vec3( 1.0 ), abs( off ) / ( BOX * 0.5 ) );
  vShown = min( 1.0, px * 0.5 ) * edge.x * edge.y * edge.z * smoothstep( 0.8, 2.2, far );
}
`;

const FRAGMENT = /* glsl */ `
varying float vShown;
void main() {
  float soft = 1.0 - smoothstep( 0.35, 1.0, length( gl_PointCoord - 0.5 ) * 2.0 );
  gl_FragColor = vec4( 0.93, 0.96, 1.0, soft * vShown * 0.85 );
}
`;

export interface Snowfall {
  readonly points: Points;
  update(dtMs: number, camera: Camera, tier: QualityTier): void;
  dispose(): void;
}

/** 카메라 둘레에 내리는 눈. 움직임은 모두 셰이더가 맡고 드로우콜은 하나다 */
export function createSnowfall(): Snowfall {
  const count = FLAKES.high;
  const at = new Float32Array(count * 3).map(() => Math.random());
  const trait = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    // 떨어지는 빠르기(m/s), 흔들리는 빠르기, 위상, 지름(m)
    trait.set(
      [
        0.7 + Math.random() * 0.7,
        0.5 + Math.random() * 0.9,
        Math.random(),
        0.045 + Math.random() * 0.055,
      ],
      i * 4,
    );
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(at, 3));
  geometry.setAttribute('trait', new BufferAttribute(trait, 4));
  const uniforms = {
    seconds: { value: 0 },
    middle: { value: new Vector3() },
    viewHeight: { value: 390 },
    zoom: captureZoom,
  };
  const material = new ShaderMaterial({
    name: 'PsvSnowfall',
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms,
    transparent: true,
    depthWrite: false,
  });
  const points = new Points(geometry, material);
  points.name = 'Snowfall';
  points.frustumCulled = false;
  points.renderOrder = 4;
  const size = new Vector2();
  const ahead = new Vector3();
  points.onBeforeRender = (renderer) => {
    uniforms.viewHeight.value = renderer.getDrawingBufferSize(size).y;
  };

  return {
    points,
    update(dtMs, camera, tier) {
      uniforms.seconds.value += dtMs / 1000;
      const middle = uniforms.middle.value;
      middle.copy(camera.position).addScaledVector(camera.getWorldDirection(ahead), AHEAD_M);
      middle.y = Math.max(LOWEST_MIDDLE_M, camera.position.y);
      geometry.setDrawRange(0, FLAKES[tier]);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
