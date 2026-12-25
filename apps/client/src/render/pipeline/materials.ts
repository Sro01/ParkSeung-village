import {
  CustomBlending,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  OneFactor,
  OneMinusSrcColorFactor,
  PlaneGeometry,
  ShaderMaterial,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { psvUniforms } from './uniforms';

/** 전구마다 다른 위상·주기(3~6초)로 숨쉬듯 밝기만 조금 오간다. 꺼지지 않는다. 움직임을 줄인 기기에서는 psvPulse가 0이다 */
const BLINK = /* glsl */ `
uniform vec2 psvPulse;
float psvBlink( float phase, float seconds ) {
  float speed = mix( 1.05, 2.09, fract( phase * 7.31 ) );
  return 0.88 + psvPulse.x * sin( seconds * speed + phase * 6.2832 );
}
`;

// clone()이 생성자를 다시 부르므로, 반투명 유령(propFader)이 복제해도 셰이더가 따라간다

/** 나뭇잎이 바람에 흔들리는 소품 재질. 땅에서 1m까지는 움직이지 않는다 */
export class LeafMaterial extends MeshLambertMaterial {
  override defines = { PSV_LEAF: '' };

  override onBeforeCompile(shader: WebGLProgramParametersWithUniforms): void {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform vec4 psvWorld;\nvarying vec3 psvRest;',
      )
      .replace(
        '#include <project_vertex>',
        /* glsl */ `
        vec4 psvAt = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          psvAt = instanceMatrix * psvAt;
        #endif
        psvAt = modelMatrix * psvAt;
        psvRest = psvAt.xyz;
        float psvLift = clamp( psvAt.y - 1.0, 0.0, 3.0 );
        float psvT = psvWorld.x * 1.25 + psvAt.x * 0.33 + psvAt.z * 0.21;
        psvAt.xz += psvWorld.y * psvLift * ( vec2( sin( psvT ), cos( psvT * 0.83 ) )
          + 0.35 * vec2( sin( psvT * 3.1 + psvAt.y * 2.0 ), cos( psvT * 2.7 + psvAt.x * 2.0 ) ) );
        vec4 mvPosition = viewMatrix * psvAt;
        gl_Position = projectionMatrix * mvPosition;`,
      );
  }
}

/**
 * 전구 크기를 화면에 맞춘다(center = 전구 가운데, 정점마다).
 * 카메라 바로 앞에서는 오므라들어 사라지고, 멀리서는 두 화소보다 작아지지 않아 카메라가 돌 때 화소 사이로 튀지 않는다
 */
function fitBulbs(shader: WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec3 center;')
    .replace(
      '#include <project_vertex>',
      /* glsl */ `#include <project_vertex>
      vec4 psvMid = vec4( center, 1.0 );
      #ifdef USE_INSTANCING
        psvMid = instanceMatrix * psvMid;
      #endif
      psvMid = modelViewMatrix * psvMid;
      vec3 psvArm = mvPosition.xyz - psvMid.xyz;
      float psvFar = - psvMid.z;
      float psvGrow = max( 1.0, psvFar * 0.0024 / max( length( psvArm ), 1e-4 ) );
      mvPosition.xyz = psvMid.xyz + psvArm * psvGrow * smoothstep( 1.6, 3.2, psvFar );
      gl_Position = projectionMatrix * mvPosition;`,
    );
}

/** `_glow`: 버텍스 컬러를 빛 없이 그대로 낸다(안개만 받는다) */
export class GlowMaterial extends MeshBasicMaterial {
  override onBeforeCompile(shader: WebGLProgramParametersWithUniforms): void {
    fitBulbs(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec4 psvWorld;')
      .replace(
        '#include <opaque_fragment>',
        'outgoingLight *= psvWorld.w;\n#include <opaque_fragment>',
      );
  }
}

/** `_twinkle`: 버텍스 컬러의 알파를 투명도가 아니라 깜빡임 위상으로 읽는다 */
export class TwinkleMaterial extends MeshBasicMaterial {
  override onBeforeCompile(shader: WebGLProgramParametersWithUniforms): void {
    fitBulbs(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec4 psvWorld;\n${BLINK}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        #ifdef USE_COLOR_ALPHA
          diffuseColor.rgb *= psvBlink( vColor.a, psvWorld.x );
          diffuseColor.a = opacity;
        #endif`,
      )
      .replace(
        '#include <opaque_fragment>',
        'outgoingLight *= psvWorld.w;\n#include <opaque_fragment>',
      );
  }
}

/** 빛나는 덩어리 하나(창문 한 칸, 전구 한 알) */
export interface GlowSpot {
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
  /** 덩어리의 반지름(m) */
  radius: number;
  /** 0~1 = 깜빡임 위상, 음수 = 계속 켜짐 */
  phase: number;
}

const HALO_VERTEX = /* glsl */ `
attribute vec3 spot;
attribute vec4 tint;
attribute float size;
uniform vec4 psvWorld;
uniform vec4 psvAir;
varying vec2 vAt;
varying vec3 vTint;
${BLINK}
void main() {
  // 가장자리의 거의 안 보이는 테는 빼고 그려 겹쳐 칠하는 넓이를 반으로 줄인다
  vAt = position.xy * 2.0 * 0.72;
  vec4 mv = viewMatrix * vec4( spot, 1.0 );
  float far = - mv.z;
  // 멀리서는 한두 픽셀로 줄어 사라지지 않게 조금 키우고, 그만큼 옅게 한다
  float grown = max( size, far * 0.007 );
  // 카메라 바로 앞의 전구 번짐은 화면을 덮으므로 없앤다. 번짐을 끈 단계에서는 크기도 0이라 그리는 픽셀이 없다
  // psvPulse.y = 번짐을 그리는 거리(m). 끝으로 갈수록 옅어져 다가갈 때 갑자기 켜지지 않는다
  float reach = 1.0 - smoothstep( psvPulse.y * 0.45, psvPulse.y, far );
  grown *= smoothstep( 1.5, 3.4, far ) * step( 0.001, psvAir.x * reach );
  mv.xy += position.xy * 2.0 * 0.72 * grown;
  // 빛나는 면 자신에게 반쯤 파묻히지 않게 카메라 쪽으로 당긴다
  mv.xyz -= normalize( mv.xyz ) * min( size * 0.6, 0.5 );
  gl_Position = projectionMatrix * mv;
  // 늘 켜진 것(네온 글자·창문)은 크기가 커서 같은 세기면 글자가 뭉개진다
  float shown = psvAir.x * ( tint.a < 0.0 ? 0.55 : psvBlink( tint.a, psvWorld.x ) );
  vTint = tint.rgb * shown * ( size / max( size, far * 0.007 ) ) * ( 1.0 - smoothstep( 14.0, 60.0, far ) * 0.85 ) * reach;
}
`;

const HALO_FRAGMENT = /* glsl */ `
varying vec2 vAt;
varying vec3 vTint;
void main() {
  float k = max( 0.0, 1.0 - length( vAt ) );
  gl_FragColor = vec4( vTint * max( 0.0, k * k * k * 0.75 + k * k * 0.12 - 0.0259 ), 1.0 );
}
`;

export const HALO_NAME = 'GlowHalos';

/** 번짐이 겹치는 것으로 볼 한 칸(m) */
const CROWD_M = 0.5;
const CROWD_MAX = 3;

/** 빛 번짐 전부를 한 번의 드로우콜로 그린다. 자리가 없으면 null */
export function createHalos(all: readonly GlowSpot[]): Mesh | null {
  if (all.length === 0) return null;
  // 전구가 빽빽한 곳(순록 머리)은 번짐이 겹쳐 하얗게 타고 여러 번 덧칠하게 된다.
  // 한 칸에 몇 개만 골라 그리고, 고른 것끼리 세기를 나눠 갖는다
  const cells = new Map<string, GlowSpot[]>();
  for (const s of all) {
    const key = [s.x, s.y, s.z].map((v) => Math.floor(v / CROWD_M)).join();
    const list = cells.get(key);
    if (list) list.push(s);
    else cells.set(key, [s]);
  }
  const shares: number[] = [];
  const spots = [...cells.values()].flatMap((list) => {
    const count = Math.min(list.length, CROWD_MAX);
    return Array.from({ length: count }, (_, i) => {
      shares.push(Math.min(1, 1.3 / count));
      return list[Math.floor((i * list.length) / count)] as GlowSpot;
    });
  });
  const quad = new PlaneGeometry(1, 1);
  const g = new InstancedBufferGeometry();
  g.setIndex(quad.index);
  g.setAttribute('position', quad.getAttribute('position'));
  const at = new Float32Array(spots.length * 3);
  const tint = new Float32Array(spots.length * 4);
  const size = new Float32Array(spots.length);
  spots.forEach((s, i) => {
    at.set([s.x, s.y, s.z], i * 3);
    const share = shares[i] ?? 1;
    const [r = 0, g = 0, b = 0] = [s.r, s.g, s.b].map((v) => Math.sqrt(v) * share);
    tint.set([r, g, b, s.phase], i * 4);
    size[i] = Math.min(0.8, 0.16 + s.radius * 2.1);
  });
  g.setAttribute('spot', new InstancedBufferAttribute(at, 3));
  g.setAttribute('tint', new InstancedBufferAttribute(tint, 4));
  g.setAttribute('size', new InstancedBufferAttribute(size, 1));
  g.instanceCount = spots.length;
  const mesh = new Mesh(
    g,
    new ShaderMaterial({
      name: 'PsvHalo',
      vertexShader: HALO_VERTEX,
      fragmentShader: HALO_FRAGMENT,
      uniforms: psvUniforms,
      transparent: true,
      depthWrite: false,
      // 더하기 대신 스크린: 번짐이 겹쳐도 흰색으로 타지 않는다
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcColorFactor,
    }),
  );
  mesh.name = HALO_NAME;
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  return mesh;
}
