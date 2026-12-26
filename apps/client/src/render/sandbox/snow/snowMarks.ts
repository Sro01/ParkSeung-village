import {
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
} from 'three';

// 조준선(점과 바닥 점) 약 110개에 방이 가득 찼을 때 날아다니는 눈덩이의 그림자를 더한 수
const CAPACITY = 240;

const VERTEX = /* glsl */ `
attribute vec4 spot;
attribute vec4 tint;
attribute vec2 shape;
varying vec2 vAt;
varying vec4 vTint;
varying float vHollow;
varying float vRim;
void main() {
  vAt = position.xy * 2.0;
  vTint = tint;
  vHollow = shape.y;
  vRim = shape.x > 0.5 ? 0.0 : 1.0;
  vec2 p = vAt * spot.w;
  if ( shape.x > 0.5 ) {
    gl_Position = projectionMatrix * viewMatrix * vec4( spot.xyz + vec3( p.x, 0.0, p.y ), 1.0 );
  } else {
    vec4 mv = viewMatrix * vec4( spot.xyz, 1.0 );
    // 멀리 있는 점이 화소보다 작아져 끊기지 않게 멀수록 키운다
    mv.xy += p * max( 1.0, - mv.z / 9.0 );
    gl_Position = projectionMatrix * mv;
    // 카메라가 등 뒤에 있어 곧게 겨눈 길은 내 몸에 다 가린다. 맨 앞에 그린다
    gl_Position.z = - 0.99 * gl_Position.w;
  }
}
`;

const FRAGMENT = /* glsl */ `
varying vec2 vAt;
varying vec4 vTint;
varying float vHollow;
varying float vRim;
const vec3 DARK = vec3( 0.07, 0.1, 0.24 );
void main() {
  float r = length( vAt );
  float disc = 1.0 - smoothstep( 0.55, 1.0, r );
  float ring = smoothstep( vHollow - 0.18, vHollow, r ) * ( 1.0 - smoothstep( 0.86, 1.0, r ) );
  // 고리 안쪽도 옅게 채워 어디에 놓였는지 눈에 띄게 한다
  float a = vHollow > 0.0 ? max( ring, 0.16 * ( 1.0 - step( 1.0, r ) ) ) : disc;
  // 세운 점과 고리는 내리는 눈·전구와 헷갈리지 않게 어두운 테를 두른다
  float rim = vRim * ( 1.0 - smoothstep( 0.9, 1.0, r ) );
  float core = vHollow > 0.0 ? smoothstep( vHollow - 0.05, vHollow + 0.05, r ) * ( 1.0 - smoothstep( 0.78, 0.88, r ) ) : 1.0 - smoothstep( 0.6, 0.72, r );
  float edge = vHollow > 0.0 ? smoothstep( vHollow - 0.18, vHollow - 0.1, r ) : 1.0;
  gl_FragColor = vRim > 0.5
    ? vec4( mix( DARK, vTint.rgb, core ), vTint.a * rim * edge * mix( 0.6, 1.0, core ) )
    : vec4( vTint.rgb, vTint.a * a );
}
`;

/** 빨강·초록·파랑(0~1) */
export type Tint = readonly [number, number, number];

export interface SnowMarks {
  readonly mesh: Mesh;
  /** 이번 프레임 것을 새로 담기 시작한다 */
  begin(): void;
  /** 땅에 누운 둥근 자국. hollow가 0이면 속이 찬 원, 크면 그만큼 속이 빈 고리 */
  flat(
    x: number,
    y: number,
    z: number,
    radius: number,
    hollow: number,
    tint: Tint,
    alpha: number,
  ): void;
  /** 늘 화면을 보는 점이나 고리. 다른 것에 가리지 않는다 */
  facing(
    x: number,
    y: number,
    z: number,
    radius: number,
    hollow: number,
    tint: Tint,
    alpha: number,
  ): void;
  end(): void;
  dispose(): void;
}

/** 조준선·조준 고리·날아가는 눈덩이의 그림자를 모두 드로우콜 하나로 그린다. 버퍼는 고정이고 매 프레임 다시 채운다 */
export function createSnowMarks(): SnowMarks {
  const quad = new PlaneGeometry(1, 1);
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex(quad.index);
  geometry.setAttribute('position', quad.getAttribute('position'));
  const attribute = (name: string, size: number) => {
    const a = new InstancedBufferAttribute(new Float32Array(CAPACITY * size), size);
    a.setUsage(DynamicDrawUsage);
    geometry.setAttribute(name, a);
    return a;
  };
  const spot = attribute('spot', 4);
  const tints = attribute('tint', 4);
  const shape = attribute('shape', 2);
  geometry.instanceCount = 0;
  const material = new ShaderMaterial({
    name: 'PsvSnowMarks',
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    // 누운 판은 카메라 쪽에서 보면 뒷면이다
    side: 2,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const mesh = new Mesh(geometry, material);
  mesh.name = 'SnowMarks';
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 3;
  let n = 0;

  const add = (
    lying: number,
    x: number,
    y: number,
    z: number,
    radius: number,
    hollow: number,
    tint: Tint,
    alpha: number,
  ) => {
    if (n === CAPACITY || alpha < 0.01) return;
    spot.setXYZW(n, x, y, z, radius);
    tints.setXYZW(n, tint[0], tint[1], tint[2], alpha);
    shape.setXY(n, lying, hollow);
    n += 1;
  };

  return {
    mesh,
    begin() {
      n = 0;
    },
    flat: (x, y, z, radius, hollow, tint, alpha) =>
      add(1, x, y + 0.03, z, radius, hollow, tint, alpha),
    facing: (x, y, z, radius, hollow, tint, alpha) => add(0, x, y, z, radius, hollow, tint, alpha),
    end() {
      geometry.instanceCount = n;
      mesh.visible = n > 0;
      if (n === 0) return;
      spot.needsUpdate = true;
      tints.needsUpdate = true;
      shape.needsUpdate = true;
    },
    dispose() {
      quad.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
