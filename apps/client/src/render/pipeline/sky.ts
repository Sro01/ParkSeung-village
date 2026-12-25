import { BackSide, BoxGeometry, Mesh, ShaderMaterial } from 'three';
import { markShared } from '../dispose';
import { AIR_PARS } from './chunks';
import { psvUniforms } from './uniforms';

const VERTEX = /* glsl */ `
varying vec3 vRay;
void main() {
  vRay = position;
  gl_Position = projectionMatrix * vec4( mat3( viewMatrix ) * position, 1.0 );
  // 가장 먼 깊이에 붙여, 이미 그린 것 뒤만 칠한다
  gl_Position.z = gl_Position.w;
}
`;

const FRAGMENT = /* glsl */ `
varying vec3 vRay;
uniform sampler2D psvNoise;
uniform vec3 psvZenith;
uniform vec3 psvCloud;
uniform vec4 psvDisc;
uniform vec4 psvWorld;
${AIR_PARS}
float starCell( vec2 p ) {
  p = fract( p * vec2( 0.1031, 0.1130 ) );
  p += dot( p, p.yx + 33.33 );
  return fract( ( p.x + p.y ) * p.x );
}
void main() {
  vec3 ray = normalize( vRay );
  float up = max( ray.y, 0.0 );
  vec3 color = mix( psvHorizonAt( ray ), psvZenith, 1.0 - exp( - up * 3.4 ) );
  float toSun = dot( ray, psvSunDir );

  if ( psvAir.z > 0.0 && up > 0.0 ) {
    vec2 g = ray.xz / ( 1.0 + ray.y ) * 62.0;
    vec2 cell = floor( g );
    float h = starCell( cell );
    if ( h > 0.86 ) {
      vec2 at = vec2( starCell( cell + 17.0 ), starCell( cell + 51.0 ) ) * 0.6 + 0.2;
      float d = length( g - cell - at );
      float size = 0.05 + 0.09 * fract( h * 91.0 );
      float blink = 0.72 + 0.28 * sin( psvWorld.x * ( 1.0 + fract( h * 57.0 ) * 2.0 ) + h * 400.0 );
      color += vec3( 0.95, 0.97, 1.0 ) * psvAir.z * blink * smoothstep( size, size * 0.25, d ) * smoothstep( 0.02, 0.25, up );
    }
  }

  if ( psvDisc.w > 0.0 ) {
    float edge = cos( psvDisc.w );
    float near = max( toSun, 0.0 );
    color += psvDisc.rgb * ( pow( near, 60.0 ) * 0.16 + pow( near, 600.0 ) * 0.25 );
    color = mix( color, psvDisc.rgb, smoothstep( edge - 0.00035, edge + 0.00025, toSun ) );
  }

  if ( psvAir.y > 0.0 && ray.y > 0.015 ) {
    vec2 uv = ray.xz / ( ray.y + 0.16 ) * 0.085 + psvWorld.x * vec2( 0.0011, 0.0004 );
    float body = texture2D( psvNoise, uv ).r * 0.72 + texture2D( psvNoise, uv * 3.1 ).a * 0.28;
    // 광원 쪽으로 조금 옮겨 읽은 값과 견줘 볼록한 쪽을 밝힌다
    float lit = texture2D( psvNoise, uv + psvSunDir.xz * 0.018 ).r;
    float from = 0.68 - psvAir.y * 0.26;
    float cover = smoothstep( from, from + 0.1, body ) * smoothstep( 0.015, 0.16, ray.y );
    vec3 tint = mix( mix( psvZenith, psvCloud, 0.72 ), psvCloud, clamp( 0.55 + ( body - lit ) * 3.2, 0.0, 1.0 ) );
    color = mix( color, tint, cover * 0.94 );
  }
  gl_FragColor = vec4( color, 1.0 );
}
`;

let parts: { geometry: BoxGeometry; material: ShaderMaterial } | null = null;

/** 하늘·구름·해(달)·별. 장면에 하나 넣는다. 색은 그 장면의 Mood를 따른다 */
export function createSkyDome(): Mesh {
  if (!parts) {
    const geometry = new BoxGeometry(2, 2, 2);
    const material = new ShaderMaterial({
      name: 'PsvSky',
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: psvUniforms,
      side: BackSide,
      depthWrite: false,
      fog: false,
    });
    markShared(geometry, material);
    parts = { geometry, material };
  }
  const dome = new Mesh(parts.geometry, parts.material);
  dome.name = 'SkyDome';
  dome.frustumCulled = false;
  // 불투명한 것을 다 그린 뒤 남은 곳만 칠해 같은 픽셀을 두 번 그리지 않는다
  dome.renderOrder = 1000;
  return dome;
}
