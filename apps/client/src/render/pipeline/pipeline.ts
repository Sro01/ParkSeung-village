import {
  Box3,
  DoubleSide,
  Mesh,
  MeshLambertMaterial,
  MeshPhongMaterial,
  MeshStandardMaterial,
  MeshToonMaterial,
  OrthographicCamera,
  Matrix4,
  Scene,
  ShaderMaterial,
  Vector3,
  InstancedMesh,
  SkinnedMesh,
  type BufferAttribute,
  type Material,
  type Object3D,
  type PerspectiveCamera,
  type WebGLRenderer,
} from 'three';
import type { QualityTier } from '../quality';
import { applyMood } from './applyMood';
import { installChunks } from './chunks';
import { HALO_NAME } from './materials';
import { flickerAt, MAX_LAMPS, moodIn, writeLight, type Mood } from './mood';
import { fitAround, fitToBox, groundFocus, mapShape, shadowMatrix } from './shadowMath';
import {
  dynamicTarget,
  DYNAMIC_TEXELS,
  noise,
  STATIC_TEXELS,
  staticTarget,
  values,
  writeMatrix,
} from './uniforms';

// 장면을 한 벌만 두고, 그림자 카메라가 볼 것을 레이어로 고른다(본 카메라는 0번만 본다)
const STATIC_LAYER = 10;
const DYNAMIC_LAYER = 11;
const LAYER_BITS = (1 << STATIC_LAYER) | (1 << DYNAMIC_LAYER);
/** 정적인 것이 이어서 바뀌는 동안(장식 등장) 다시 굽는 간격 */
const REBAKE_MS = 120;
/** 움직이는 것의 그림자를 그리는 자리: 화면 가운데 바닥이되 카메라에서 이만큼까지 */
const FOCUS_REACH = 10;
const DYNAMIC_DEPTH = 60;
const TIER_LEVEL: Readonly<Record<QualityTier, number>> = { bare: -1, low: 0, mid: 1, high: 2 };

const DEPTH_VERTEX = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
void main() {
  #include <begin_vertex>
  #include <skinbase_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
}
`;

const staticRoots = new WeakSet<Object3D>();
const movingRoots = new WeakSet<Object3D>();

/** 이 아래는 움직이지 않는다: 그림자를 한 번 구워 두고, 보이는 것이나 자리가 바뀌면 저절로 다시 굽는다 */
export function markStatic(root: Object3D): void {
  staticRoots.add(root);
}

/** 정적인 묶음 안에서 매 프레임 움직이는 것(그네) */
export function markMoving(root: Object3D): void {
  movingRoots.add(root);
}

function isLit(m: Material): boolean {
  return (
    m instanceof MeshLambertMaterial ||
    m instanceof MeshStandardMaterial ||
    m instanceof MeshPhongMaterial ||
    m instanceof MeshToonMaterial
  );
}

/** 빛을 받는 불투명한 것이 그림자를 드리운다. 반투명해진 소품은 깊이만 그리는 유령(opacity 1)이 대신한다 */
function casts(o: Mesh): boolean {
  const m = o.material;
  return Array.isArray(m) ? m.some((x) => isLit(x) && x.opacity >= 1) : isLit(m) && m.opacity >= 1;
}

/** 우리 빛을 쓰는 재질을 가장 싼 셰이더로 바꾸거나 되돌린다. 단계가 그대로면 비교만 한다 */
function setBare(o: Mesh, bare: boolean): void {
  const m = o.material;
  if (Array.isArray(m)) for (const x of m) flipBare(x, bare);
  else flipBare(m, bare);
}

function flipBare(m: Material & { defines?: Record<string, unknown> }, bare: boolean): void {
  if ((m.defines?.PSV_BARE !== undefined) === bare) return;
  const { PSV_BARE: _, ...rest } = m.defines ?? {};
  m.defines = bare ? { ...rest, PSV_BARE: '' } : rest;
  m.needsUpdate = true;
}

export interface RenderPipeline {
  render(scene: Scene, camera: PerspectiveCamera, dtMs: number): void;
  setQuality(tier: QualityTier): void;
  /** 처음 그릴 때 끊기지 않게 장면의 셰이더를 미리 컴파일한다 */
  prepare(scene: Scene, camera: PerspectiveCamera): Promise<void>;
  dispose(): void;
}

export function createPipeline(renderer: WebGLRenderer): RenderPipeline {
  installChunks();
  renderer.info.autoReset = false;
  const upload = () => {
    renderer.initRenderTarget(staticTarget);
    renderer.initRenderTarget(dynamicTarget);
    renderer.initTexture(noise);
  };
  upload();

  const depth = new ShaderMaterial({
    name: 'PsvDepth',
    vertexShader: DEPTH_VERTEX,
    fragmentShader: 'void main() { gl_FragColor = vec4( 1.0 ); }',
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1.6,
    polygonOffsetUnits: 3,
    colorWrite: false,
  });
  // 메시 종류가 다른 것이 재질 하나를 같이 쓰면 three가 그릴 때마다 셰이더 키를 다시 만든다
  const skinnedDepth = depth.clone();
  const instancedDepth = depth.clone();
  const depthFor = (o: Mesh) =>
    o instanceof SkinnedMesh ? skinnedDepth : o instanceof InstancedMesh ? instancedDepth : depth;

  // 본 장면의 자식을 그대로 가리키는 껍데기. 장면이 달라야 three가 조명 상태를 섞지 않는다
  const shell = new Scene();
  shell.matrixWorldAutoUpdate = false;
  const noChildren = shell.children;

  const staticCamera = new OrthographicCamera();
  staticCamera.layers.set(STATIC_LAYER);
  const dynamicCamera = new OrthographicCamera();
  dynamicCamera.layers.set(DYNAMIC_LAYER);

  // 움직임을 줄이도록 한 기기에서는 전구와 모닥불이 일렁이지 않는다
  const calm = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  values.pulse[0] = calm ? 0 : 0.12;

  let level = 2;
  let bakedScene: Scene | null = null;
  let bakedSign = 0;
  let bakedMood: Mood | null = null;
  let sinceBake = 0;
  let seconds = 0;

  const sun = new Vector3();
  const look = new Vector3();
  const focus = new Vector3();
  const bounds = new Box3();
  const box = new Box3();
  const matrix = new Matrix4();

  // ---- 장면 훑기: 그림자를 드리우는 것을 정적·동적으로 나누고, 정적인 것이 바뀌었는지 숫자 하나로 안다 ----
  const fixtures: Mesh[] = [];
  const movers: Mesh[] = [];
  const worn: Mesh['material'][] = [];
  let sign = 0;
  const mix = (v: number) => {
    sign = (Math.imul(sign, 31) + v) | 0;
  };
  const scan = (o: Object3D, fixed: boolean): void => {
    if (!o.visible) return;
    if (staticRoots.has(o)) fixed = true;
    else if (movingRoots.has(o)) fixed = false;
    if (o instanceof Mesh) {
      setBare(o, level < 0);
      // 번짐을 끈 단계에서는 꼭짓점 셰이더도 돌리지 않는다
      if (o.name === HALO_NAME) o.layers.mask = level > 0 ? 1 : 0;
      const cast = casts(o);
      const bits = !cast ? 0 : fixed ? 1 << STATIC_LAYER : 1 << DYNAMIC_LAYER;
      o.layers.mask = (o.layers.mask & ~LAYER_BITS) | bits;
      if (cast && !fixed) movers.push(o);
      if (cast && fixed) {
        fixtures.push(o);
        // 유령은 원본과 같은 그림자라 다시 구울 까닭이 아니다
        if (o.name !== 'PropGhost') {
          mix(o.id);
          mix((o.geometry as { id: number }).id);
          // 한 버퍼를 고쳐 쓰는 것(눈사람)은 꼭짓점을 새로 올릴 때마다 바뀐다
          mix((o.geometry.getAttribute('position') as BufferAttribute).version);
          const e = o.matrixWorld.elements;
          for (let i = 0; i < 15; i++) mix(Math.round((e[i] ?? 0) * 1000));
        }
      }
    }
    for (const c of o.children) scan(c, fixed);
  };

  const growBounds = (o: Object3D): void => {
    if (!o.visible) return;
    if (o instanceof Mesh && o.layers.mask & (1 << STATIC_LAYER)) {
      const im = o as unknown as InstancedMesh;
      if (im.isInstancedMesh) {
        if (!im.boundingBox) im.computeBoundingBox();
        if (im.boundingBox) box.copy(im.boundingBox);
      } else {
        const g = (o as Mesh).geometry;
        if (!g.boundingBox) g.computeBoundingBox();
        if (g.boundingBox) box.copy(g.boundingBox);
      }
      bounds.union(box.applyMatrix4(o.matrixWorld));
    }
    for (const c of o.children) growBounds(c);
  };

  const drawShadow = (
    scene: Scene,
    casters: readonly Mesh[],
    camera: OrthographicCamera,
    target: typeof staticTarget,
  ) => {
    worn.length = 0;
    for (const o of casters) {
      worn.push(o.material);
      o.material = depthFor(o);
    }
    shell.children = scene.children;
    const before = renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(target);
      renderer.render(shell, camera);
    } finally {
      // 그리다 던지면 타깃이 묶인 채 남아 화면도 그림자 지도에 그려진다
      renderer.setRenderTarget(before);
      shell.children = noChildren;
      casters.forEach((o, i) => {
        o.material = worn[i] ?? o.material;
      });
    }
  };

  // 텍스처와 지오메트리는 three가 다시 올리지만, GPU에서 구운 그림자 지도는 우리가 다시 구워야 한다
  const onRestored = () => {
    upload();
    bakedScene = null;
  };
  renderer.domElement.addEventListener('webglcontextrestored', onRestored);

  return {
    render(scene, camera, dtMs) {
      seconds += dtMs / 1000;
      sinceBake += dtMs;
      renderer.info.reset();
      const mood = moodIn(scene);
      applyMood(mood);
      values.world[0] = seconds;
      // 번짐은 같은 자리를 여러 번 덧칠해 가장 비싸다. low에서는 바닥에 구운 빛만 남긴다
      values.air[0] = level > 0 ? mood.glow.halo : 0;
      // bare에서는 구름과 별도 뺀다
      const bare = level < 0;
      values.air[1] = bare ? 0 : mood.air.clouds;
      values.air[2] = bare ? 0 : mood.air.stars;
      for (let i = 0; i < mood.lamps.length && i < MAX_LAMPS; i++) {
        const l = mood.lamps[i];
        if (!l) continue;
        writeLight(
          values.lampColor,
          i * 3,
          l.color,
          l.strength * flickerAt(seconds, calm ? 0 : (l.flicker ?? 0), i),
        );
      }

      scene.updateMatrixWorld();
      if (!camera.parent) camera.updateMatrixWorld();
      fixtures.length = movers.length = sign = 0;
      scan(scene, false);

      const moved = scene !== bakedScene || mood.sun !== bakedMood?.sun;
      if (moved || (sign !== bakedSign && sinceBake >= REBAKE_MS)) {
        bakedScene = scene;
        bakedMood = mood;
        bakedSign = sign;
        sinceBake = 0;
        values.texel[0] = values.texel[1] = 0;
        if (fixtures.length > 0) {
          bounds.makeEmpty();
          growBounds(scene);
          fitToBox(staticCamera, sun.fromArray(values.sunDir), bounds);
          const wide = staticCamera.right * 2;
          const tall = staticCamera.top * 2;
          const [w, h] = mapShape(wide, tall, STATIC_TEXELS);
          staticTarget.setSize(w, h);
          drawShadow(scene, fixtures, staticCamera, staticTarget);
          writeMatrix(values.staticMatrix, shadowMatrix(staticCamera, matrix));
          values.texel[0] = 1 / w;
          values.texel[1] = 1 / h;
          // 한 칸 넘게 밀면 얇은 처마의 그림자가 빗살로 지워진다
          values.shadow[0] = Math.max(wide / w, tall / h) * 0.65;
        }
      }

      const live = level > 0 && movers.length > 0;
      values.texel[2] = values.texel[3] = live ? 1 / DYNAMIC_TEXELS : 0;
      if (live) {
        camera.getWorldDirection(look);
        const span = mood.shadowSpan;
        groundFocus(camera.position, look, Math.min(FOCUS_REACH, span / 2), focus);
        fitAround(
          dynamicCamera,
          sun.fromArray(values.sunDir),
          focus,
          span,
          DYNAMIC_TEXELS,
          DYNAMIC_DEPTH,
        );
        drawShadow(scene, movers, dynamicCamera, dynamicTarget);
        writeMatrix(values.dynamicMatrix, shadowMatrix(dynamicCamera, matrix));
        values.shadow[1] = (span / DYNAMIC_TEXELS) * 1.6;
      }

      const auto = scene.matrixWorldAutoUpdate;
      scene.matrixWorldAutoUpdate = false;
      renderer.render(scene, camera);
      scene.matrixWorldAutoUpdate = auto;
    },
    setQuality(tier) {
      level = TIER_LEVEL[tier];
      values.shadow[2] = level;
      values.pulse[1] = level > 1 ? 90 : 36;
    },
    async prepare(scene, camera) {
      // 단계에 맞는 셰이더를 고른 뒤 컴파일한다. 아니면 첫 프레임에 전부 다시 컴파일한다
      scene.traverse((o) => {
        if (o instanceof Mesh) setBare(o, level < 0);
      });
      await renderer.compileAsync(scene, camera);
    },
    dispose() {
      renderer.domElement.removeEventListener('webglcontextrestored', onRestored);
      for (const m of [depth, skinnedDepth, instancedDepth]) m.dispose();
      staticTarget.dispose();
      dynamicTarget.dispose();
      noise.dispose();
    },
  };
}
