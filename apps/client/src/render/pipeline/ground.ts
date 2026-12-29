import type { SurfaceKind } from '@psv/shared';
import {
  Color,
  DataTexture,
  LinearFilter,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
  Vector2,
  Vector3,
} from 'three';
import { LIGHT_PARS, AIR_PARS } from './chunks';
import type { Mood } from './mood';
import {
  bakeGroundGlow,
  bakeSurfaceMap,
  BORDER_RANGE,
  GLOW_RANGE,
  KIND_INDEX,
  type ContactRect,
  type GroundGlow,
  type SurfaceRect,
} from './surfaceMap';
import { psvUniforms } from './uniforms';

export const SURFACE_COLORS: Readonly<Record<SurfaceKind, string>> = {
  grass: '#79c257',
  road: '#5a5d68',
  sidewalk: '#dfd3bd',
  plaza: '#ecdfc2',
  paving: '#d0c8bb',
  sand: '#e6cf94',
  dirt: '#c6ab7c',
  slope: '#649a47',
  parking: '#8c8e95',
  snow: '#eef4fd',
  snowPath: '#cdd9ea',
  ice: '#a9d4f0',
  wood: '#e8c795',
  rug: '#f4b9a8',
};

const VERTEX = /* glsl */ `
attribute vec3 color;
attribute float kind;
varying vec3 vBase;
varying vec3 vWorld;
varying vec3 vNormalW;
varying float vKind;
#include <fog_pars_vertex>
void main() {
  vBase = color;
  vKind = kind;
  vNormalW = normal;
  vec4 world = modelMatrix * vec4( position, 1.0 );
  vWorld = world.xyz;
  vec4 mvPosition = viewMatrix * world;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const K = (kind: SurfaceKind) => String(KIND_INDEX[kind]);

/** kind 번호는 KIND_INDEX와 같다. 그 밖(중앙선·옹벽 옆면)은 결 없이 칠한다 */
export const PLAIN_KIND = 20;

const FRAGMENT = /* glsl */ `
varying vec3 vBase;
varying vec3 vWorld;
varying vec3 vNormalW;
varying float vKind;
uniform sampler2D psvNoise;
uniform sampler2D surfaceMap;
uniform sampler2D glowMap;
uniform vec2 mapSize;
uniform vec3 grassColor;
uniform vec3 snowColor;
uniform vec3 curbColor;
uniform vec4 psvWorld;
#include <common>
#include <fog_pars_fragment>
${AIR_PARS}${LIGHT_PARS}

/** 줄눈. 화면 한 픽셀보다 가늘어지면 옅어져 멀리서 지글거리지 않는다 */
float seam( float c, float width ) {
  float w = fwidth( c );
  float d = abs( fract( c + 0.5 ) - 0.5 );
  return ( 1.0 - smoothstep( width, width + w * 1.5, d ) ) * clamp( 1.3 - w * 5.0, 0.0, 1.0 );
}

vec3 grassy( vec3 base, vec2 p, float macro, float mid, float grain ) {
  // 넓은 얼룩(햇볕에 노란 곳, 짙은 곳) + 풀 뭉치
  vec3 c = base * mix( vec3( 0.80, 0.90, 0.82 ), vec3( 1.13, 1.07, 0.86 ), smoothstep( 0.3, 0.7, macro ) );
  c *= 0.87 + 0.26 * smoothstep( 0.34, 0.66, mid );
  return c * ( 0.93 + 0.14 * grain );
}

vec3 snowy( vec3 base, float macro, float mid, float grain ) {
  vec3 c = base * mix( vec3( 0.86, 0.90, 0.99 ), vec3( 1.02 ), smoothstep( 0.28, 0.68, macro ) );
  return c * ( 0.95 + 0.07 * smoothstep( 0.35, 0.65, mid ) + 0.03 * grain );
}

void main() {
#ifdef PSV_BARE
  // 결을 읽지 않고 바탕색에 맵 그림자만 얹는다
  vec3 up = normalize( vNormalW );
  vec3 lit = psvAmbient( up ) + psvLamps( vWorld, up ) + psvSunColor * max( dot( up, psvSunDir ), 0.0 ) * psvStaticShadow( vWorld, up );
  gl_FragColor = vec4( psvGraded( vBase * lit * RECIPROCAL_PI ), 1.0 );
#else
  vec2 p = vWorld.xz;
  int kind = int( vKind + 0.5 );
  vec3 big = texture2D( psvNoise, p * 0.021 ).rga;
  vec4 fine = texture2D( psvNoise, p * 0.17 );
  float macro = big.r;
  float mid = fine.b;
  float grain = texture2D( psvNoise, p * 0.61 ).g;
  vec3 base = vBase;
  float gloss = 0.0;

  vec4 info = vec4( 0.0, 1.0, 0.0, 0.0 );
  int near = kind;
  vec2 uv = p / mapSize;
  if ( kind < ${PLAIN_KIND} && all( greaterThan( uv, vec2( 0.0 ) ) ) && all( lessThan( uv, vec2( 1.0 ) ) ) ) {
    info = texture2D( surfaceMap, uv );
    near = int( texelFetch( surfaceMap, ivec2( uv * vec2( textureSize( surfaceMap, 0 ) ) ), 0 ).r * 255.0 + 0.5 );
  }
  float border = info.g * ${BORDER_RANGE.toFixed(1)};

  if ( kind <= ${K('slope')} ) {
    base = grassy( base, p, macro, mid, grain );
    // 길가의 풀은 밟혀 조금 어둡다
    base *= mix( 0.86, 1.0, smoothstep( 0.0, 0.5, border + ( mid - 0.5 ) * 0.4 ) );
  } else if ( kind == ${K('road')} || kind == ${K('parking')} ) {
    base *= 0.88 + 0.24 * macro;
    base *= 0.90 + 0.20 * grain;
    // 바퀴가 지나 반들해진 줄과 갓길에 쌓인 먼지
    base *= mix( 0.80, 1.0, smoothstep( 0.0, 0.7, border + ( mid - 0.5 ) * 0.5 ) );
  } else if ( kind == ${K('sidewalk')} ) {
    vec2 t = p * vec2( 1.0, 1.0 );
    float tint = texture2D( psvNoise, ( floor( t ) + 0.5 ) / 256.0 ).g;
    base *= 0.93 + 0.12 * tint;
    base *= 1.0 - 0.20 * max( seam( t.x, 0.018 ), seam( t.y, 0.018 ) );
    base *= 0.96 + 0.08 * grain;
  } else if ( kind == ${K('plaza')} ) {
    vec2 t = p * 0.5;
    vec2 id = floor( t );
    float check = mod( id.x + id.y, 2.0 );
    vec2 q = abs( fract( t ) - 0.5 );
    float diamond = q.x + q.y;
    float w = fwidth( diamond ) + 0.004;
    float inlay = 1.0 - smoothstep( 0.16 - w, 0.16 + w, diamond );
    base *= mix( vec3( 1.02 ), vec3( 0.93, 0.90, 0.86 ), check );
    base = mix( base, base * vec3( 0.90, 0.74, 0.62 ), inlay * 0.75 );
    base *= 1.0 - 0.16 * max( seam( t.x, 0.012 ), seam( t.y, 0.012 ) );
    base *= 0.95 + 0.10 * grain;
  } else if ( kind == ${K('paving')} ) {
    vec2 t = p * vec2( 1.6, 3.2 );
    t.x += 0.5 * mod( floor( t.y ), 2.0 );
    float tint = texture2D( psvNoise, ( floor( t ) + 0.5 ) / 256.0 ).g;
    base *= mix( vec3( 0.90, 0.88, 0.86 ), vec3( 1.05, 1.02, 0.98 ), tint );
    base *= 1.0 - 0.20 * max( seam( t.x, 0.03 ), seam( t.y, 0.05 ) );
  } else if ( kind == ${K('sand')} || kind == ${K('dirt')} ) {
    float ripple = sin( ( p.x * 0.6 + p.y ) * 5.0 + mid * 9.0 );
    base *= 0.92 + 0.16 * macro + 0.03 * ripple * clamp( 1.2 - fwidth( p.y ) * 6.0, 0.0, 1.0 );
    base *= 0.90 + 0.20 * grain;
  } else if ( kind == ${K('snow')} ) {
    base = snowy( base, macro, mid, grain );
  } else if ( kind == ${K('snowPath')} ) {
    base *= 0.90 + 0.10 * smoothstep( 0.35, 0.6, mid ) + 0.08 * grain;
  } else if ( kind == ${K('wood')} ) {
    // 동서로 긴 널마루: 널마다 색이 조금씩 다르고 이음매가 엇갈린다
    float row = floor( p.y * 1.25 );
    vec2 t = vec2( p.x * 0.25 + row * 0.37, p.y * 1.25 );
    float tint = texture2D( psvNoise, ( floor( t ) + 0.5 ) / 256.0 ).g;
    base *= mix( vec3( 0.91, 0.88, 0.85 ), vec3( 1.06, 1.04, 1.01 ), tint );
    base *= 1.0 - 0.18 * max( seam( t.x, 0.004 ), seam( t.y, 0.016 ) );
    base *= 0.97 + 0.06 * grain;
  } else if ( kind == ${K('rug')} ) {
    base *= 0.93 + 0.14 * grain;
    // 가장자리에서 일정한 거리에 두른 크림색 테와 가는 줄
    float w = fwidth( border ) + 0.01;
    float band = smoothstep( 0.35 - w, 0.35, border ) - smoothstep( 0.75, 0.75 + w, border );
    float line = smoothstep( 1.05 - w, 1.05, border ) - smoothstep( 1.17, 1.17 + w, border );
    base = mix( base, vec3( 1.0, 0.86, 0.66 ), max( band, line ) );
  } else if ( kind == ${K('ice')} ) {
    float vein = abs( macro - 0.5 ) + abs( mid - 0.5 ) * 0.35;
    base = mix( vec3( 0.92, 0.97, 1.0 ), base, smoothstep( 0.0, 0.05, vein ) );
    gloss = 1.0;
  }

  // 경계: 풀과 눈은 옆 바닥으로 들쭉날쭉 넘어오고, 인도와 차도 사이에는 연석이 있다
  float ragged = 0.03 + 0.30 * smoothstep( 0.32, 0.72, mid );
  if ( kind > ${K('slope')} && kind < ${PLAIN_KIND} && near <= ${K('slope')} && border < ragged )
    base = mix( grassy( grassColor, p, macro, mid, grain ) * 0.84, base, smoothstep( ragged - 0.05, ragged, border ) );
  if ( kind > ${K('snow')} && kind < ${PLAIN_KIND} && near == ${K('snow')} )
    base = mix( snowy( snowColor, macro, mid, grain ), base, smoothstep( ragged * 0.6, ragged * 1.5 + 0.1, border ) );
  if ( kind == ${K('sidewalk')} && near == ${K('road')} ) {
    float w = fwidth( border );
    base = mix( curbColor * ( 0.94 + 0.1 * grain ), base, smoothstep( 0.20, 0.20 + w, border ) );
    base *= 1.0 - 0.28 * ( 1.0 - smoothstep( 0.02, 0.02 + w, abs( border - 0.21 ) ) );
  }

  vec3 n = normalize( vNormalW );
  float contact = 1.0 - info.b * 0.55;
  float facing = dot( n, psvSunDir );
  vec3 light = psvAmbient( n ) * contact + psvLamps( vWorld, n );
  // 색색의 전구가 섞여도 바닥에는 따뜻한 빛으로 깔린다
  vec3 warm = texture2D( glowMap, uv ).rgb * vec3( 1.0, 0.84, 0.64 );
  light += warm * warm * ${GLOW_RANGE.toFixed(1)};
  float sun = 0.0;
  if ( facing > 0.0 ) {
    sun = facing * psvShadow( vWorld, n ) * mix( 1.0, contact, 0.5 );
    light += psvSunColor * sun;
  }
  vec3 color = base * light * RECIPROCAL_PI;

  if ( psvWorld.z > 0.0 && ( kind == ${K('snow')} || kind == ${K('ice')} || near == ${K('snow')} ) ) {
    vec3 toEye = cameraPosition - vWorld;
    float d = length( toEye );
    // 눈 알갱이: 보는 자리가 바뀌면 다른 알갱이가 반짝인다
    float spark = texture2D( psvNoise, p * 0.9 + toEye.xz / d * 0.35 ).g;
    color += ( psvSunColor * ( 0.25 + sun ) + psvLamps( vWorld, n ) ) * smoothstep( 0.965, 1.0, spark ) * psvWorld.z * smoothstep( 22.0, 5.0, d ) * 0.55;
    if ( gloss > 0.0 ) {
      vec3 r = reflect( - toEye / d, n );
      color += psvSunColor * pow( max( dot( r, psvSunDir ), 0.0 ), 60.0 ) * 0.8 + psvSky * 0.12 * pow( 1.0 - max( toEye.y / d, 0.0 ), 3.0 );
    }
  }

  gl_FragColor = vec4( psvGraded( color ), 1.0 );
#endif
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;

/** 맵 지면의 재질. 지오메트리는 color(기본 색)와 kind(종류 번호) 속성을 갖는다 */
export function createGroundMaterial(
  mood: Mood,
  size: { width: number; depth: number },
  rects: readonly SurfaceRect[],
  contacts: readonly ContactRect[],
  glows: readonly GroundGlow[],
): ShaderMaterial {
  const baked = bakeSurfaceMap(size.width, size.depth, rects, contacts);
  const map = new DataTexture(baked.data, baked.width, baked.height);
  map.magFilter = map.minFilter = LinearFilter;
  map.needsUpdate = true;
  const lit = bakeGroundGlow(size.width, size.depth, glows, mood.glow.ground);
  const glowMap = new DataTexture(lit.data, lit.width, lit.height);
  glowMap.magFilter = glowMap.minFilter = LinearFilter;
  glowMap.needsUpdate = true;
  const color = (kind: SurfaceKind) => {
    const c = new Color(SURFACE_COLORS[kind]);
    return new Vector3(c.r, c.g, c.b);
  };
  const curb = new Color('#f1ebde');
  const material = new ShaderMaterial({
    name: 'PsvGround',
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    fog: true,
    uniforms: {
      ...UniformsUtils.clone(UniformsLib.fog),
      ...psvUniforms,
      surfaceMap: { value: map },
      glowMap: { value: glowMap },
      mapSize: { value: new Vector2(size.width, size.depth) },
      grassColor: { value: color('grass') },
      snowColor: { value: color('snow') },
      curbColor: { value: new Vector3(curb.r, curb.g, curb.b) },
    },
  });
  return material;
}
