import { groundHeight, type MapDef, type SurfaceKind, type Vec2 } from '@psv/shared';
import {
  CustomBlending,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  SrcColorFactor,
  ZeroFactor,
} from 'three';

const CAPACITY = 160;
const STRIDE_M = 0.55;
const HALF_GAIT_M = 0.12;
/** 한 번에 이만큼 넘게 옮기면 걸은 것이 아니라 순간이동이다 */
const JUMP_M = 1.5;

const VERTEX = /* glsl */ `
attribute vec4 spot;
attribute float born;
uniform float seconds;
varying vec2 vAt;
varying float vDeep;
void main() {
  vAt = position.xz * 2.0;
  vDeep = 1.0 - smoothstep( 7.0, 13.0, seconds - born );
  vec2 p = position.xz * vec2( 0.17, 0.32 ) * step( 0.001, vDeep );
  float s = sin( spot.w );
  float c = cos( spot.w );
  vec3 at = spot.xyz + vec3( p.x * c + p.y * s, 0.0, p.y * c - p.x * s );
  gl_Position = projectionMatrix * viewMatrix * vec4( at, 1.0 );
}
`;

const FRAGMENT = /* glsl */ `
varying vec2 vAt;
varying float vDeep;
void main() {
  // 앞이 넓고 뒤꿈치가 좁은 신발 자국
  float wide = mix( 0.72, 1.0, smoothstep( -0.4, 0.4, vAt.y ) );
  float k = ( 1.0 - smoothstep( 0.6, 1.0, length( vec2( vAt.x / wide, vAt.y ) ) ) ) * vDeep;
  gl_FragColor = vec4( mix( vec3( 1.0 ), vec3( 0.62, 0.68, 0.82 ), k ), 1.0 );
}
`;

const SNOWY: readonly SurfaceKind[] = ['snow', 'snowPath'];

/** 발자국이 남는 눈밭인지. 겹친 바닥은 나중에 깐 것이 위다 */
export function isSnowy(map: Pick<MapDef, 'surfaces'>, at: Vec2): boolean {
  let top: SurfaceKind | null = null;
  for (const { kind, min, max } of map.surfaces)
    if (at.x >= min.x && at.x <= max.x && at.z >= min.z && at.z <= max.z) top = kind;
  return top !== null && SNOWY.includes(top);
}

export interface Footprints {
  readonly mesh: Mesh;
  /** 걷는 이의 이번 프레임 자리. 한 걸음 옮길 때마다 왼발·오른발이 번갈아 찍힌다 */
  walk(id: string, x: number, z: number): void;
  forget(id: string): void;
  update(dtMs: number): void;
  dispose(): void;
}

/** 모두의 발자국을 드로우콜 하나로 그린다. 상한을 넘으면 오래된 것부터 고쳐 쓴다 */
export function createFootprints(map: MapDef): Footprints {
  const quad = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex(quad.index);
  geometry.setAttribute('position', quad.getAttribute('position'));
  const spot = new InstancedBufferAttribute(new Float32Array(CAPACITY * 4), 4);
  const born = new InstancedBufferAttribute(new Float32Array(CAPACITY).fill(-1e3), 1);
  spot.setUsage(DynamicDrawUsage);
  born.setUsage(DynamicDrawUsage);
  geometry.setAttribute('spot', spot);
  geometry.setAttribute('born', born);
  geometry.instanceCount = 0;
  const seconds = { value: 0 };
  const material = new ShaderMaterial({
    name: 'PsvFootprints',
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: { seconds },
    transparent: true,
    depthWrite: false,
    // 바닥색에 곱해 어느 빛에서도 눌린 눈으로 보인다
    blending: CustomBlending,
    blendSrc: ZeroFactor,
    blendDst: SrcColorFactor,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mesh = new Mesh(geometry, material);
  mesh.name = 'Footprints';
  mesh.frustumCulled = false;
  mesh.visible = false;

  const walkers = new Map<string, { x: number; z: number; side: number }>();
  let head = 0;

  return {
    mesh,
    walk(id, x, z) {
      const w = walkers.get(id);
      if (!w) {
        walkers.set(id, { x, z, side: 1 });
        return;
      }
      const dx = x - w.x;
      const dz = z - w.z;
      const d = Math.hypot(dx, dz);
      if (d < STRIDE_M) return;
      w.x = x;
      w.z = z;
      if (d > JUMP_M) return;
      w.side = -w.side;
      const at = { x: x - (dz / d) * HALF_GAIT_M * w.side, z: z + (dx / d) * HALF_GAIT_M * w.side };
      if (!isSnowy(map, at)) return;
      spot.setXYZW(head, at.x, groundHeight(map, at) + 0.015, at.z, Math.atan2(dx, dz));
      born.setX(head, seconds.value);
      spot.needsUpdate = true;
      born.needsUpdate = true;
      head = (head + 1) % CAPACITY;
      geometry.instanceCount = Math.max(geometry.instanceCount, head || CAPACITY);
      mesh.visible = true;
    },
    forget(id) {
      walkers.delete(id);
    },
    update(dtMs) {
      seconds.value += dtMs / 1000;
    },
    dispose() {
      quad.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
