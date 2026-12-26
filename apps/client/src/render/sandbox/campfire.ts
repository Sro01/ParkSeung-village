import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  Sphere,
  Vector3,
  type WebGLProgramParametersWithUniforms,
} from 'three';

/** 화질 단계(bare, low, mid, high)마다 보이는 알갱이 수. 불꽃 갈래는 줄이지 않는다 */
const SPARKS = [3, 5, 9, 12] as const;
const SMOKE = [4, 5, 7, 8] as const;

const SIDES = 6;
/** 불꽃 갈래의 [높이, 반지름] 비율과 그 위로 칠하는 색 */
const TONGUE = [
  [0, 0.6, '#fff2a8'],
  [0.12, 0.9, '#fff2a8'],
  [0.24, 1, '#ffc744'],
  [0.38, 0.88, '#ffc744'],
  [0.52, 0.7, '#ff8f2a'],
  [0.68, 0.48, '#ff8f2a'],
  [0.82, 0.28, '#ff5a1f'],
  [1, 0, ''],
] as const;
/** 끝에서 떨어져 나와 솟다가 사라지는 불꽃 조각 */
const LICK = [
  [0, 0, '#ffc744'],
  [0.3, 1, '#ff8f2a'],
  [0.6, 0.6, '#ff5a1f'],
  [1, 0, ''],
] as const;

const TAU = Math.PI * 2;
/** 0~1. 불마다 같은 모양이면 되므로 번호로 정한다 */
const scatter = (i: number, salt: number) => {
  const v = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return v - Math.floor(v);
};

const STEADY = 0;
const RISING = 1;
const SPARK = 2;
const EMBER = 3;

class Builder {
  private readonly position: number[] = [];
  private readonly color: number[] = [];
  private readonly spot: number[] = [];
  private readonly trait: number[] = [];

  /** spot = 자리 x·z, 반지름, 높이. trait = 종류, 위상, 빠르기, 번호 */
  add(
    points: readonly (readonly [number, number, number])[],
    hex: string,
    spot: readonly number[],
    trait: readonly number[],
    alphas?: readonly number[],
  ): void {
    const { r, g, b } = new Color(hex);
    points.forEach((p, i) => {
      this.position.push(...p);
      this.color.push(r, g, b, alphas?.[i] ?? 1);
      this.spot.push(...spot);
      this.trait.push(...trait);
    });
  }

  build(top: number): BufferGeometry {
    const g = new BufferGeometry();
    for (const [name, data, size] of [
      ['position', this.position, 3],
      ['color', this.color, 4],
      ['spot', this.spot, 4],
      ['trait', this.trait, 4],
    ] as const)
      g.setAttribute(name, new BufferAttribute(new Float32Array(data), size));
    // 자리는 셰이더가 정하므로 화면 밖 판정에 쓸 크기를 직접 준다
    g.boundingSphere = new Sphere(new Vector3(0, top / 2, 0), top * 0.75);
    return g;
  }
}

function addTongue(
  out: Builder,
  rings: readonly (readonly [number, number, string])[],
  spot: readonly number[],
  trait: readonly number[],
): void {
  const at = (t: number, r: number, k: number): [number, number, number] => {
    const a = (TAU * k) / SIDES + t * 1.4;
    return [r * Math.sin(a), t, r * Math.cos(a)];
  };
  rings.slice(1).forEach(([t1, r1], i) => {
    const [t0, r0, hex] = rings[i] ?? [0, 0, ''];
    for (let k = 0; k < SIDES; k++) {
      const [a, b, c, d] = [at(t0, r0, k), at(t0, r0, k + 1), at(t1, r1, k + 1), at(t1, r1, k)];
      if (r0 > 0) out.add([a, b, c], hex, spot, trait);
      if (r1 > 0) out.add([a, c, d], hex, spot, trait);
    }
  });
}

/** 팔면체의 여덟 면 */
function addBit(out: Builder, hex: string, spot: readonly number[], trait: readonly number[]) {
  for (const x of [-1, 1])
    for (const y of [-1, 1])
      for (const z of [-1, 1]) {
        const face: [number, number, number][] = [
          [x, 0, 0],
          [0, y, 0],
          [0, 0, z],
        ];
        out.add(x * y * z > 0 ? face : face.reverse(), hex, spot, trait);
      }
}

function flameGeometry(): BufferGeometry {
  const out = new Builder();
  // 키 큰 두 갈래가 서로 엇갈려 끝이 갈라져 보인다
  addTongue(out, TONGUE, [-0.07, 0.03, 0.31, 1.42], [STEADY, 0.1, 3.9, 0]);
  addTongue(out, TONGUE, [0.12, -0.04, 0.27, 1.14], [STEADY, 0.62, 4.7, 1]);
  for (let i = 0; i < 5; i++) {
    const a = (TAU * i) / 5 + 0.5;
    addTongue(
      out,
      TONGUE,
      [
        0.34 * Math.cos(a),
        0.34 * Math.sin(a),
        0.18 + 0.05 * scatter(i, 1),
        0.68 + 0.3 * scatter(i, 2),
      ],
      [STEADY, scatter(i, 3), 4.6 + 1.8 * scatter(i, 4), i + 2],
    );
  }
  for (let i = 0; i < 4; i++)
    addTongue(
      out,
      LICK,
      [0.2 * Math.cos(i * 2.4), 0.2 * Math.sin(i * 2.4), 0.1 + 0.04 * scatter(i, 5), 0.42],
      [RISING, i / 4 + 0.1 * scatter(i, 6), 0.85 + 0.25 * scatter(i, 7), i],
    );
  for (let i = 0; i < SPARKS[3]; i++)
    addBit(
      out,
      i % 3 ? '#ffb347' : '#ffe08a',
      [0.4 * scatter(i, 8) - 0.2, 0.4 * scatter(i, 9) - 0.2, 0.05 + 0.025 * scatter(i, 10), 0],
      [SPARK, scatter(i, 11), 0.42 + 0.3 * scatter(i, 12), i],
    );
  for (let i = 0; i < 7; i++) {
    const a = i * 2.4;
    addBit(
      out,
      '#ff5a1f',
      [0.42 * Math.cos(a), 0.42 * Math.sin(a), 0.12, 0],
      [EMBER, i / 7, 1.2, i],
    );
  }
  return out.build(3.4);
}

/** 가운데만 진하고 가장자리가 투명한 팔각형. 셰이더가 카메라를 보게 세운다 */
function smokeGeometry(): BufferGeometry {
  const out = new Builder();
  const count = SMOKE[3];
  for (let i = 0; i < count; i++)
    for (let k = 0; k < 8; k++) {
      const rim = (n: number): [number, number, number] => [
        Math.cos((TAU * n) / 8),
        Math.sin((TAU * n) / 8),
        0,
      ];
      out.add(
        [[0, 0, 0], rim(k), rim(k + 1)],
        '#ffffff',
        [
          0.24 * scatter(i, 13) - 0.12,
          0.24 * scatter(i, 14) - 0.12,
          0.85 + 0.3 * scatter(i, 15),
          0,
        ],
        [0, scatter(i, 16), 0, i],
        [1, 0, 0],
      );
    }
  return out.build(5);
}

const PARS = /* glsl */ `#include <common>
attribute vec4 spot;
attribute vec4 trait;
uniform vec4 psvWorld;
uniform vec4 psvShadowP;
uniform vec2 psvPulse;
// 움직임을 줄인 기기에서는 불꽃이 멈추고 알갱이는 그리지 않는다
#define FIRE_LIVE step( 0.0001, psvPulse.x )
float fireCount( vec4 byTier ) {
  float z = psvShadowP.z;
  return z < -0.5 ? byTier.x : z < 0.5 ? byTier.y : z < 1.5 ? byTier.z : byTier.w;
}
`;

const vec4 = (n: readonly number[]) => `vec4( ${n.map((v) => v.toFixed(1)).join(', ')} )`;

// 밝기는 그대로 두고 모양만 바꾼다. 번쩍이면 눈이 아프다
const FLAME_MOVE = /* glsl */ `
vec3 transformed = position;
{
  float live = FIRE_LIVE;
  float t = position.y;
  float beat = psvWorld.x * live * trait.z + trait.y * 6.2832;
  if ( trait.x < 0.5 ) {
    float tall = 1.0 + 0.15 * sin( beat ) + 0.1 * sin( beat * 1.73 + 1.7 );
    // 옆구리의 불룩한 곳이 위로 타고 오른다
    float bulge = 1.0 + 0.2 * t * sin( t * 7.0 - beat * 1.5 ) - 0.1 * sin( beat );
    transformed.xz *= spot.z * bulge;
    transformed.xz += t * t * ( 0.13 + 0.1 * spot.w ) * vec2(
      sin( beat * 0.83 - t * 2.8 ) + 0.35,
      cos( beat * 0.61 - t * 2.4 + trait.w ) );
    transformed.y = 0.12 + t * spot.w * tall;
    transformed.xz += spot.xy;
  } else if ( trait.x < 1.5 ) {
    float age = fract( psvWorld.x * trait.z + trait.y );
    float grown = sin( 3.1416 * sqrt( age ) ) * live;
    transformed.xz *= spot.z * grown;
    transformed.y = 0.62 + age * 1.15 + t * spot.w * grown;
    transformed.xz += spot.xy * ( 1.0 - age * 0.6 )
      + age * vec2( 0.16 + 0.1 * sin( beat + t * 2.0 ), 0.12 * cos( beat * 1.3 + trait.w * 2.0 ) );
  } else if ( trait.x < 2.5 ) {
    float age = fract( psvWorld.x * trait.z + trait.y );
    float shown = live * step( trait.w + 0.5, fireCount( ${vec4(SPARKS)} ) );
    transformed *= spot.z * shown * smoothstep( 0.0, 0.08, age ) * ( 1.0 - age * age );
    float turn = age * 7.0 + trait.w * 2.4;
    transformed.y += 0.5 + 2.5 * age * ( 1.45 - 0.45 * age );
    transformed.xz += spot.xy * ( 1.0 + age * 2.0 ) + age * vec2( 0.45, 0.0 )
      + age * 0.16 * vec2( sin( turn ), cos( turn * 0.8 ) );
  } else {
    transformed = transformed * spot.z + vec3( spot.x, 0.1, spot.y );
    vColor.rgb *= 0.92 + 0.08 * sin( beat );
  }
  vColor.rgb *= psvWorld.w;
}
`;

const SMOKE_SECONDS = 5.2;
const SMOKE_MOVE = /* glsl */ `
vec3 transformed = vec3( 0.0 );
float smokeSize = 0.0;
{
  // 번호대로 고르게 띄우고 조금씩만 흩뜨린다
  float count = fireCount( ${vec4(SMOKE)} );
  float age = fract( psvWorld.x / ${SMOKE_SECONDS.toFixed(1)} + ( trait.w + trait.y * 0.5 ) / count );
  float shown = FIRE_LIVE * step( trait.w + 0.5, count );
  float curl = age * 5.0 + trait.y * 6.2832;
  // 불꽃 위에서 시작해 눈과 같은 쪽(+x)으로 갈수록 더 흐른다
  transformed.y = 1.5 + 2.7 * age * ( 1.3 - 0.3 * age );
  transformed.xz = spot.xy + vec2( 1.5 * age * age + 0.3 * age, 0.0 )
    + age * 0.22 * vec2( sin( curl ), cos( curl * 0.8 ) );
  smokeSize = spot.z * mix( 0.17, 0.62, sqrt( age ) ) * shown;
  vColor.a *= 1.7 * smoothstep( 0.0, 0.14, age ) * ( 1.0 - age ) * ( 1.0 - age * 0.4 );
  vColor.rgb = mix( vec3( 0.58, 0.4, 0.3 ), vec3( 0.46, 0.5, 0.62 ), smoothstep( 0.0, 0.45, age ) );
}
`;

const SMOKE_FACE = /* glsl */ `#include <project_vertex>
  // 카메라 바로 앞의 연기는 화면을 덮으므로 없앤다
  float smokeFar = smoothstep( 1.8, 4.0, - mvPosition.z );
  mvPosition.xy += position.xy * smokeSize * step( 0.001, smokeFar );
  vColor.a *= smokeFar;
  gl_Position = projectionMatrix * mvPosition;`;

class FlameMaterial extends MeshBasicMaterial {
  override onBeforeCompile(shader: WebGLProgramParametersWithUniforms): void {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', PARS)
      .replace('#include <begin_vertex>', FLAME_MOVE);
  }
}

class SmokeMaterial extends MeshBasicMaterial {
  override onBeforeCompile(shader: WebGLProgramParametersWithUniforms): void {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', PARS)
      .replace('#include <begin_vertex>', SMOKE_MOVE)
      .replace('#include <project_vertex>', SMOKE_FACE);
  }
}

/** 타오르는 불꽃·불씨·숯(드로우콜 하나)과 연기(하나). 움직임은 모두 셰이더가 맡는다. 원점 = 모닥불 바닥 가운데 */
export function createCampfire(): Group {
  const root = new Group();
  root.name = 'Campfire';
  const flames = new Mesh(flameGeometry(), new FlameMaterial({ vertexColors: true }));
  flames.name = 'CampfireFlames';
  const smoke = new Mesh(
    smokeGeometry(),
    new SmokeMaterial({ vertexColors: true, transparent: true, depthWrite: false }),
  );
  smoke.name = 'CampfireSmoke';
  smoke.renderOrder = 2;
  root.add(flames, smoke);
  return root;
}
