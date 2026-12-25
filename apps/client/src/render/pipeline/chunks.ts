import { ShaderChunk, ShaderLib } from 'three';
import { MAX_LAMPS } from './mood';
import { psvUniforms } from './uniforms';

/** 하늘·안개가 함께 쓰는 색. 화면 색(sRGB) 그대로 계산한다 */
export const AIR_PARS = /* glsl */ `
#ifndef PSV_AIR
#define PSV_AIR
uniform vec3 psvSunDir;
uniform vec3 psvHorizon;
uniform vec3 psvAirGlow;
uniform vec4 psvAir;
vec3 psvHorizonAt( vec3 ray ) {
#ifdef PSV_BARE
  return psvHorizon;
#else
  float toward = max( dot( ray, psvSunDir ) * 0.5 + 0.5, 0.0 );
  toward *= toward;
  return mix( psvHorizon, psvAirGlow, toward * toward * psvAir.w );
#endif
}
#endif
`;

/** 우리 빛 식: 하늘빛 + 해(달)×그림자 + 점광원 */
export const LIGHT_PARS = /* glsl */ `
#ifndef PSV_LIGHT
#define PSV_LIGHT
uniform sampler2DShadow psvStaticMap;
uniform sampler2DShadow psvDynamicMap;
uniform mat4 psvStaticMatrix;
uniform mat4 psvDynamicMatrix;
uniform vec4 psvTexel;
uniform vec4 psvShadowP;
uniform vec3 psvSunColor;
uniform vec3 psvSky;
uniform vec3 psvBounce;
uniform mat4 psvLampAt[ 2 ];
uniform vec3 psvLampColor[ ${MAX_LAMPS} ];
uniform vec4 psvGrade;

// 칸 안의 자리에 따라 읽는 곳과 무게를 옮겨, 칸이 커도 가장자리가 계단이나 물결 없이 이어진다(하드웨어 2×2 필터 이용)
/** 3×3칸 텐트 필터. 네 번 읽는다 */
float psvTent3( sampler2DShadow map, vec2 t, vec3 c ) {
  vec2 uv = c.xy / t;
  vec2 base = floor( uv + 0.5 );
  vec2 f = uv + 0.5 - base;
  base -= 0.5;
  vec2 w0 = 3.0 - 2.0 * f;
  vec2 w1 = 1.0 + 2.0 * f;
  vec2 a = ( base + ( 2.0 - f ) / w0 - 1.0 ) * t;
  vec2 b = ( base + f / w1 + 1.0 ) * t;
  return ( w0.x * w0.y * texture( map, vec3( a, c.z ) ) + w1.x * w0.y * texture( map, vec3( b.x, a.y, c.z ) )
    + w0.x * w1.y * texture( map, vec3( a.x, b.y, c.z ) ) + w1.x * w1.y * texture( map, vec3( b, c.z ) ) ) / 16.0;
}

/** 5×5칸 텐트 필터. 아홉 번 읽는다 */
float psvTent5( sampler2DShadow map, vec2 t, vec3 c ) {
  vec2 uv = c.xy / t;
  vec2 base = floor( uv + 0.5 );
  vec2 f = uv + 0.5 - base;
  base -= 0.5;
  vec2 w0 = 4.0 - 3.0 * f;
  vec2 w2 = 1.0 + 3.0 * f;
  vec2 p0 = ( base + ( 3.0 - 2.0 * f ) / w0 - 2.0 ) * t;
  vec2 p1 = ( base + ( 3.0 + f ) / 7.0 ) * t;
  vec2 p2 = ( base + f / w2 + 2.0 ) * t;
  float s = w0.y * ( w0.x * texture( map, vec3( p0, c.z ) ) + 7.0 * texture( map, vec3( p1.x, p0.y, c.z ) ) + w2.x * texture( map, vec3( p2.x, p0.y, c.z ) ) );
  s += 7.0 * ( w0.x * texture( map, vec3( p0.x, p1.y, c.z ) ) + 7.0 * texture( map, vec3( p1, c.z ) ) + w2.x * texture( map, vec3( p2.x, p1.y, c.z ) ) );
  s += w2.y * ( w0.x * texture( map, vec3( p0.x, p2.y, c.z ) ) + 7.0 * texture( map, vec3( p1.x, p2.y, c.z ) ) + w2.x * texture( map, vec3( p2, c.z ) ) );
  return s / 144.0;
}

float psvStaticShadow( vec3 p, vec3 n ) {
  vec3 c = ( psvStaticMatrix * vec4( p + n * psvShadowP.x, 1.0 ) ).xyz;
  if ( psvTexel.x == 0.0 || any( greaterThan( abs( c - 0.5 ), vec3( 0.5 ) ) ) ) return 1.0;
#ifdef PSV_BARE
  return texture( psvStaticMap, c );
#else
  vec2 t = psvTexel.xy;
  if ( psvShadowP.z < 0.5 ) return texture( psvStaticMap, c );
  return psvShadowP.z < 1.5 ? psvTent3( psvStaticMap, t, c ) : psvTent5( psvStaticMap, t, c );
#endif
}

float psvDynamicShadow( vec3 p, vec3 n ) {
  if ( psvTexel.z == 0.0 ) return 1.0;
  vec3 c = ( psvDynamicMatrix * vec4( p + n * psvShadowP.y, 1.0 ) ).xyz;
  if ( any( greaterThan( abs( c - 0.5 ), vec3( 0.5 ) ) ) ) return 1.0;
  return psvTent3( psvDynamicMap, psvTexel.zw, c );
}

#ifdef PSV_LEAF
varying vec3 psvRest;
#endif

float psvShadow( vec3 p, vec3 n ) {
#ifdef PSV_LEAF
  // 정적 그림자는 흔들리지 않은 잎으로 구웠다. 흔들린 자리로 읽으면 잎이 제 그림자를 들락거려 깜빡인다
  float s = psvStaticShadow( psvRest, n );
#else
  float s = psvStaticShadow( p, n );
#endif
#ifdef PSV_BARE
  return s;
#else
  return s > 0.01 ? s * psvDynamicShadow( p, n ) : s;
#endif
}

vec3 psvAmbient( vec3 n ) {
  return mix( psvBounce, psvSky, n.y * 0.5 + 0.5 );
}

/** 점광원 넷의 세기. 뒷면도 조금 물들어 눈밭과 사람이 함께 따뜻해진다 */
vec4 psvFourLamps( mat4 at, vec3 p, vec3 n ) {
  vec4 x = at[ 0 ] - p.x;
  vec4 y = at[ 1 ] - p.y;
  vec4 z = at[ 2 ] - p.z;
  vec4 d2 = x * x + y * y + z * z;
  vec4 k = max( 1.0 - d2 * at[ 3 ], 0.0 );
  if ( k.x + k.y + k.z + k.w <= 0.0 ) return vec4( 0.0 );
  vec4 facing = max( ( x * n.x + y * n.y + z * n.z ) * inversesqrt( d2 + 0.01 ) * 0.75 + 0.25, 0.0 );
  return k * k * facing / ( 1.0 + d2 * 0.25 );
}

vec3 psvLamps( vec3 p, vec3 n ) {
#ifdef PSV_BARE
  // 맨 앞 자리(모닥불)만, 방향 없이
  vec3 near = vec3( psvLampAt[ 0 ][ 0 ].x, psvLampAt[ 0 ][ 1 ].x, psvLampAt[ 0 ][ 2 ].x ) - p;
  float fade = max( 0.0, 1.0 - dot( near, near ) * psvLampAt[ 0 ][ 3 ].x );
  return psvLampColor[ 0 ] * ( fade * fade * 0.2 * min( psvGrade.x, 1.0 ) );
#else
  // 반복문과 변수 색인으로 쓰면 Metal에서 두 배 느려진다. 펼친 채로 둔다
  vec3 sum = vec3( 0.0 );
  if ( psvGrade.x > 0.0 ) {
    vec4 w = psvFourLamps( psvLampAt[ 0 ], p, n );
    sum += psvLampColor[ 0 ] * w.x + psvLampColor[ 1 ] * w.y + psvLampColor[ 2 ] * w.z + psvLampColor[ 3 ] * w.w;
  }
  if ( psvGrade.x > 4.0 ) {
    vec4 w = psvFourLamps( psvLampAt[ 1 ], p, n );
    sum += psvLampColor[ 4 ] * w.x + psvLampColor[ 5 ] * w.y + psvLampColor[ 6 ] * w.z + psvLampColor[ 7 ] * w.w;
  }
  return sum;
#endif
}

/** 밝은 쪽만 부드럽게 누르고 채도를 조금 올린다(후처리 패스 없이) */
vec3 psvGraded( vec3 c ) {
  c *= psvGrade.y;
  c = max( mix( vec3( dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ) ), c, psvGrade.z ), 0.0 );
  float knee = psvGrade.w;
  vec3 over = max( c - knee, 0.0 );
  return min( c, knee ) + ( 1.0 - knee ) * ( 1.0 - exp( - over / ( 1.0 - knee ) ) );
}
#endif
`;

const MATERIAL_PARS = /* glsl */ `
uniform vec3 psvRimDir;
uniform vec3 psvRim;
uniform vec3 psvFill;
uniform vec3 psvFur;
uniform vec4 psvPeople;
`;

const LIT = 'defined( LAMBERT ) || defined( STANDARD ) || defined( PHONG ) || defined( TOON )';

// 뷰 공간 위치·법선을 월드로 되돌려 쓰므로 정점 셰이더와 재질은 손대지 않는다
const DIRECT = /* glsl */ `
#if defined( RE_Direct )
  vec3 psvN = normalize( ( vec4( geometryNormal, 0.0 ) * viewMatrix ).xyz );
  vec3 psvP = cameraPosition - ( vec4( vViewPosition, 0.0 ) * viewMatrix ).xyz;
  directLight.visible = true;
  if ( dot( psvN, psvSunDir ) > 0.0 ) {
    directLight.direction = ( viewMatrix * vec4( psvSunDir, 0.0 ) ).xyz;
    directLight.color = psvSunColor * psvShadow( psvP, psvN );
    RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  }
  #if ! defined( PSV_FUR ) && ! defined( PSV_BARE )
    directLight.direction = psvRimDir;
    directLight.color = psvRim;
    RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  #endif
#endif
`;

const AMBIENT_LINE = 'vec3 irradiance = getAmbientLightIrradiance( ambientLightColor );';
const AMBIENT = /* glsl */ `${AMBIENT_LINE}
#if defined( RE_Direct )
  // 땅에 가까울수록 하늘이 덜 보인다: 물체 아래쪽이 조금 가라앉아 땅에 붙어 보인다
  irradiance += psvAmbient( psvN ) * mix( 0.78, 1.0, smoothstep( 0.0, 1.1, psvP.y ) ) + psvLamps( psvP, psvN )
    + psvFill * max( dot( geometryNormal, geometryViewDir ), 0.0 );
  #ifdef PSV_PERSON
    irradiance += psvPeople.rgb * ( 0.3 + 0.7 * max( dot( geometryNormal, geometryViewDir ), 0.0 ) );
  #endif
  #ifdef PSV_LEAF
    irradiance += psvSunColor * vec3( 1.0, 1.05, 0.55 ) * psvPeople.w;
  #endif
#endif
`;

function patch(chunk: keyof typeof ShaderChunk, from: string, to: string): void {
  const source = ShaderChunk[chunk];
  // three를 올려 청크가 바뀌면 조용히 그림자가 사라지는 대신 바로 드러나게 한다
  if (!source.includes(from)) throw new Error(`three 셰이더 청크 ${chunk}가 바뀌었다`);
  (ShaderChunk as Record<string, string>)[chunk] = source.replace(from, to);
}

let installed = false;

/**
 * three의 공용 셰이더 청크를 우리 빛·안개·색으로 갈아 끼운다. 평범한 MeshLambertMaterial·MeshStandardMaterial이
 * 연결 코드 없이 우리 그림자를 받는다. 첫 재질이 컴파일되기 전에 한 번 부른다
 */
export function installChunks(): void {
  if (installed) return;
  installed = true;

  patch(
    'lights_pars_begin',
    'uniform bool receiveShadow;',
    `uniform bool receiveShadow;
${AIR_PARS}${LIGHT_PARS}${MATERIAL_PARS}`,
  );
  patch(
    'lights_fragment_begin',
    '#if ( NUM_SUN_LIGHTS > 0 || NUM_DIR_LIGHTS > 0 || NUM_POINT_LIGHTS > 0 || NUM_SPOT_LIGHTS > 0 )',
    '#if 1',
  );
  patch(
    'lights_fragment_begin',
    '#if defined( RE_IndirectDiffuse )',
    `${DIRECT}
#if defined( RE_IndirectDiffuse )`,
  );
  patch('lights_fragment_begin', AMBIENT_LINE, AMBIENT);
  patch(
    'opaque_fragment',
    'gl_FragColor = vec4( outgoingLight, diffuseColor.a );',
    `#if ${LIT}
  outgoingLight = psvGraded( outgoingLight );
#endif
gl_FragColor = vec4( outgoingLight, diffuseColor.a );`,
  );

  patch(
    'fog_pars_vertex',
    'varying float vFogDepth;',
    'varying float vFogDepth;\nvarying vec3 vPsvRay;',
  );
  patch(
    'fog_vertex',
    'vFogDepth = - mvPosition.z;',
    'vFogDepth = - mvPosition.z;\nvPsvRay = ( vec4( mvPosition.xyz, 0.0 ) * viewMatrix ).xyz;',
  );
  patch(
    'fog_pars_fragment',
    'varying float vFogDepth;',
    `varying float vFogDepth;\nvarying vec3 vPsvRay;\n${AIR_PARS}`,
  );
  patch(
    'fog_fragment',
    'gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );',
    `if ( fogFactor > 0.0 )
    gl_FragColor.rgb = mix( gl_FragColor.rgb, psvHorizonAt( normalize( vPsvRay ) ), fogFactor );`,
  );

  for (const shader of Object.values(ShaderLib)) Object.assign(shader.uniforms, psvUniforms);
}
