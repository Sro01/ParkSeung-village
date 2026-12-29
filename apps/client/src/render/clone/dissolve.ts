import {
  Group,
  Matrix4,
  SkinnedMesh,
  type BufferGeometry,
  type Material,
  type Skeleton,
} from 'three';
import { disposeObject } from '../dispose';
import { NO_SHADOW_OPACITY } from '../sandbox/noShadow';

export interface DissolvePart {
  geometry: BufferGeometry;
  material: Material;
}

/** 홀로그램으로 보이는 몸 하나. 재질은 이 몸만의 것이다 */
export interface Dissolve {
  readonly root: Group;
  /** gone = 꺼진 정도(0 = 평소 모습 그대로, 1 = 안 보임) */
  update(gone: number, dtMs: number): void;
  dispose(): void;
}

/** 이보다 흐려지면 그림자를 거둔다 */
const SHADOW_UNTIL = 0.4;

// 띠와 줄은 월드 높이로 나눠, 멀리서도 몸에 붙어 보인다
const VERTEX = /* glsl */ `
  float psvBand = floor( ( modelMatrix * vec4( transformed, 1.0 ) ).y * 9.0 );
  float psvTear = fract( sin( psvBand * 12.9898 + floor( psvGone.y * 9.0 ) * 78.233 ) * 43758.5453 );
  mvPosition.x += ( psvTear - 0.5 ) * step( 0.62, fract( psvTear * 7.0 ) ) * 0.16 * smoothstep( 0.02, 0.3, psvGone.x );
  gl_Position = projectionMatrix * mvPosition;`;

// 밝기는 초당 한두 번만 느리게 오간다(번쩍임에 민감한 사람을 위해). 줄마다 꺼지는 때가 달라 스르륵 사라진다
const FRAGMENT = /* glsl */ `
  float psvRow = ( cameraPosition - ( vec4( vViewPosition, 0.0 ) * viewMatrix ).xyz ).y * 22.0 + psvGone.y * 1.2;
  float psvLast = fract( sin( floor( psvRow ) * 91.345 ) * 47453.5453 ) * 0.4;
  float psvScan = 0.5 + 0.5 * sin( psvRow * 6.2832 );
  float psvHolo = smoothstep( 0.0, 0.28, psvGone.x );
  float psvEdge = 1.0 - abs( dot( normalize( normal ), normalize( vViewPosition ) ) );
  outgoingLight = mix( outgoingLight, outgoingLight * 0.7
    + vec3( 0.06, 0.34, 0.38 ) * ( 0.35 + 0.65 * psvScan ) + vec3( 0.1, 0.5, 0.52 ) * psvEdge * psvEdge, psvHolo );
  diffuseColor.a = mix( 1.0, ( 0.72 + 0.06 * sin( psvGone.y * 9.0 ) ) * ( 0.7 + 0.3 * psvScan ), psvHolo )
    * ( 1.0 - smoothstep( 0.3 + psvLast, 0.6 + psvLast, psvGone.x ) );
  #include <opaque_fragment>`;

type Defined = Material & { defines?: Record<string, unknown> };

function hologram(source: Defined, gone: { value: [number, number] }): Material {
  const made: Defined = source.clone();
  // clone은 defines와 셰이더 덧댐을 옮기지 않는다
  made.defines = { ...source.defines };
  made.transparent = true;
  made.onBeforeCompile = (shader, renderer) => {
    source.onBeforeCompile(shader, renderer);
    shader.uniforms.psvGone = gone;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec2 psvGone;')
      .replace('#include <project_vertex>', `#include <project_vertex>${VERTEX}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec2 psvGone;')
      .replace('#include <opaque_fragment>', FRAGMENT);
  };
  made.customProgramCacheKey = () => `${source.customProgramCacheKey()}psvGone`;
  return made;
}

/**
 * 뼈가 선 자리에 반투명하게 그린다. 지오메트리와 뼈는 부른 쪽 것을 그대로 쓴다.
 * order = 그리는 차례. 안에 든 것을 먼저 그려야 겉의 홀로그램에 비친다
 */
export function createDissolve(
  parts: readonly DissolvePart[],
  skeleton: Skeleton,
  order: number,
): Dissolve {
  const root = new Group();
  root.name = 'Dissolve';
  const gone = { value: [0, 0] as [number, number] };
  const materials: Material[] = [];
  const add = ({ geometry, material }: DissolvePart, renderOrder: number, depthOnly: boolean) => {
    const made = hologram(material, gone);
    made.colorWrite = !depthOnly;
    materials.push(made);
    const mesh = new SkinnedMesh(geometry, made);
    mesh.bind(skeleton, new Matrix4());
    mesh.frustumCulled = false;
    mesh.renderOrder = renderOrder;
    root.add(mesh);
  };
  // 깊이를 먼저 그려 두면 겹친 다리나 몸속이 비치지 않는다
  for (const part of parts) add(part, order, true);
  for (const part of parts) add(part, order + 0.5, false);

  return {
    root,
    update(k, dtMs) {
      gone.value[0] = k;
      gone.value[1] += dtMs / 1000;
      root.visible = k < 1;
      for (const m of materials) m.opacity = k < SHADOW_UNTIL ? 1 : NO_SHADOW_OPACITY;
    },
    dispose: () => disposeObject(root),
  };
}
