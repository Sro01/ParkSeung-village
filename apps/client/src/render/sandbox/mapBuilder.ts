import {
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  type Fog,
  Group,
  InstancedMesh,
  Matrix3,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Quaternion,
  RingGeometry,
  SRGBColorSpace,
  TextureLoader,
  Vector3,
  type Material,
  type Object3D,
  type Texture,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  MAPS,
  MINIGAMES,
  PROP_FOOTPRINTS,
  VILLAGE_DECORATIONS,
  groundHeight,
  type CloneMapDef,
  type HouseResident,
  type MapDef,
  type MapProp,
  type MapScenery,
  type PortalMap,
  type PropKind,
  type Vec2,
} from '@psv/shared';
import { loadGltf, unloadGltf, type GLTF } from '../assets';
import { disposeObject } from '../dispose';
import type { Engine } from '../engine';
import {
  createGroundMaterial,
  createHalos,
  createSkyDome,
  GlowMaterial,
  glowSpots,
  islandCenters,
  horizonColor,
  KIND_INDEX,
  LeafMaterial,
  markMoving,
  markStatic,
  moodFog,
  moodOf,
  PLAIN_KIND,
  SURFACE_COLORS,
  TwinkleMaterial,
  type ContactRect,
  type GlowSpot,
  type Mood,
} from '../pipeline';
import { createCampfire } from './campfire';
import { createHousePlates } from './housePlates';
import { createBlocker, type Blocker } from './occlusion';
import { OVERHEAD, PROP_FADES, VANISH_NEAR } from './propFades';
import { gateMinigame, groundPlan, planPropBatches, roadCenterLines } from './mapPlan';
import {
  blockersOf,
  createPropFader,
  instancePart,
  meshPart,
  type FadePart,
  type FadeTarget,
  type PropFader,
} from './propFader';
import { createSignTexture, isSignFaceNode, signSpec, type SignFaceNode } from './signs';
import { createSwings, type SwingSeatPose } from './swing';

export type { SwingSeatPose };

export interface MapView {
  /** 맵 전체(지면·소품·표시). 원점 = 맵 격자 북서 모서리라 맵 좌표 그대로 놓인다 */
  readonly root: Group;
  /** 씬에 넣을 하늘색·안개(부르는 쪽이 scene.background·scene.fog에 넣는다) */
  readonly background: Color;
  /** 이 맵의 빛·공기(부르는 쪽이 setMood로 씬에 건다) */
  readonly mood: Mood;
  readonly fog: Fog;
  /** 발전도 장식(deco_N)을 켜고 끈다. 목록에 없는 장식은 숨긴다 */
  setDecorations(ids: readonly string[]): void;
  /** 장식 하나의 3D 객체(등장 연출용). 이 맵에 없는 장식이면 undefined */
  decoration(id: string): Object3D | undefined;
  /** 이 맵들로 가는 포털의 표지판·바닥 표시만 보인다. 처음엔 모두 숨겨져 있다 */
  setOpenPortals(open: readonly PortalMap[]): void;
  /** 집에 사는 사람이 바뀌면 문패를 바꾼다. 문패 없이 만든 맵이면 아무 일도 하지 않는다 */
  setResidents(residents: readonly HouseResident[]): void;
  /** 카메라를 가리는 소품·장식을 반투명하게 한다. 매 프레임 update를 부르고, 해제는 이 뷰의 dispose가 한다 */
  readonly fader: PropFader;
  /** 지금 불투명하게 보이는 벽·소품·가구의 가리는 면. 부를 때마다 같은 배열을 다시 채운다 */
  solids(): readonly Blocker[];
  /** 사람이 탄 그네 자리(SeatSpot.key) 전부. 바뀔 때만 부른다. 빠진 자리는 흔들림이 잦아든다 */
  setSwingRiders(keys: ReadonlySet<string>): void;
  /** 그네 자리의 지금 모습을 out에 쓴다(update 뒤에 부른다). 그네 자리가 아니면 false */
  swingSeat(key: string, out: SwingSeatPose): boolean;
  /** 입구 표시 깜빡임, 그네 흔들림 */
  update(dtMs: number): void;
  /** 만든 지오메트리·재질·텍스처를 해제하고 소품 glb를 쓰는 맵이 더 없으면 캐시에서 내린다. 두 번 불러도 안전 */
  dispose(): void;
}

// 안개가 다 덮는 거리보다 넓어야 멀리서 땅끝이 보이지 않는다(반전 연출의 안개는 420m까지)
const OUTSIDE_MARGIN = 450;
const OUTSIDE_Y = -0.04;
const LINE_LIFT = 0.012;
const PHOTO_URL = '/images/seungjil-billboard.webp';

const SKIRT_COLOR = '#8c7656';
const CENTER_LINE_COLOR = '#f2c230';
const ENTRANCE_COLOR = '#ffd23f';
const PORTAL_COLOR = '#b57bff';
const EVENT_PORTAL_COLOR = '#ff4b55';
const CLONE_GATE_COLOR = '#3fdcff';

/** 마을 맵과, 집·포털·장식이 없는 게임 맵 */
type BuildableMap = MapDef | CloneMapDef;

export const propsUrl = (map: BuildableMap) => `/models/props-${map.id}.glb`;

// 샌드박스와 씅질이 찾기가 같은 소품 glb를 동시에 쓰므로, 마지막 맵 뷰가 해제될 때만 캐시에서 내린다
const users = new Map<string, number>();

async function acquireProps(url: string): Promise<GLTF> {
  users.set(url, (users.get(url) ?? 0) + 1);
  try {
    return await loadGltf(url);
  } catch (e) {
    releaseProps(url);
    throw e;
  }
}

function releaseProps(url: string): void {
  const n = (users.get(url) ?? 0) - 1;
  if (n > 0) {
    users.set(url, n);
    return;
  }
  users.delete(url);
  void unloadGltf(url);
}

function placement(map: MapScenery, at: Vec2, rotY: number, out = new Matrix4()): Matrix4 {
  return out.compose(
    new Vector3(at.x, groundHeight(map, at), at.z),
    new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), rotY),
    new Vector3(1, 1, 1),
  );
}

function freeze(obj: Object3D): void {
  obj.updateMatrix();
  obj.matrixAutoUpdate = false;
}

function childMeshes(node: Object3D): Mesh[] {
  return node.children.filter((c): c is Mesh => c instanceof Mesh);
}

// ---------- 지면 ----------

class ColoredMesh {
  pos: number[] = [];
  col: number[] = [];
  nor: number[] = [];
  kind: number[] = [];
  private c = new Color();
  private n = new Vector3();
  private e = new Vector3();

  quad(a: Vector3, b: Vector3, c: Vector3, d: Vector3, color: string, kind: number): void {
    this.c.set(color);
    this.n.subVectors(b, a).cross(this.e.subVectors(c, a)).normalize();
    for (const v of [a, b, c, a, c, d]) {
      this.pos.push(v.x, v.y, v.z);
      this.nor.push(this.n.x, this.n.y, this.n.z);
      this.col.push(this.c.r, this.c.g, this.c.b);
      this.kind.push(kind);
    }
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3));
    g.setAttribute('kind', new BufferAttribute(new Float32Array(this.kind), 1));
    g.computeBoundingSphere();
    return g;
  }
}

/** 땅에 닿은 소품의 바닥 넓이. 통과형 아치는 기둥만 닿아 뺀다 */
function contactsOf(map: MapScenery): ContactRect[] {
  return map.props.flatMap((p) => {
    const { w, d, h, walkable } = PROP_FOOTPRINTS[p.kind];
    if (walkable) return [];
    return {
      x: p.at.x,
      z: p.at.z,
      rotY: p.rotY,
      halfW: w / 2,
      halfD: d / 2,
      reach: Math.min(1.1, 0.35 + h * 0.13),
    };
  });
}

function buildGround(map: MapScenery, mood: Mood, glows: readonly GlowSpot[]): Mesh {
  const plan = groundPlan(map);
  const w = map.widthCells * map.cellSize;
  const d = map.depthCells * map.cellSize;
  const m = new ColoredMesh();
  const v = (x: number, y: number, z: number) => new Vector3(x, y, z);

  // 반시계(위에서 볼 때) 순서: 북서 → 남서 → 남동 → 북동
  const o = OUTSIDE_MARGIN;
  m.quad(
    v(-o, OUTSIDE_Y, -o),
    v(-o, OUTSIDE_Y, d + o),
    v(w + o, OUTSIDE_Y, d + o),
    v(w + o, OUTSIDE_Y, -o),
    mood.outside.color,
    KIND_INDEX[mood.outside.kind],
  );

  for (const q of plan.quads) {
    const y = (x: number, z: number) => q.heightAt(x, z);
    m.quad(
      v(q.min.x, y(q.min.x, q.min.z), q.min.z),
      v(q.min.x, y(q.min.x, q.max.z), q.max.z),
      v(q.max.x, y(q.max.x, q.max.z), q.max.z),
      v(q.max.x, y(q.max.x, q.min.z), q.min.z),
      SURFACE_COLORS[q.kind],
      KIND_INDEX[q.kind],
    );
  }
  for (const l of roadCenterLines(map.surfaces)) {
    const y = (x: number, z: number) => groundHeight(map, { x, z }) + LINE_LIFT;
    m.quad(
      v(l.min.x, y(l.min.x, l.min.z), l.min.z),
      v(l.min.x, y(l.min.x, l.max.z), l.max.z),
      v(l.max.x, y(l.max.x, l.max.z), l.max.z),
      v(l.max.x, y(l.max.x, l.min.z), l.min.z),
      CENTER_LINE_COLOR,
      PLAIN_KIND,
    );
  }
  for (const s of plan.skirts) {
    if (s.topA < 0.01 && s.topB < 0.01) continue;
    m.quad(
      v(s.a.x, s.topA, s.a.z),
      v(s.a.x, OUTSIDE_Y, s.a.z),
      v(s.b.x, OUTSIDE_Y, s.b.z),
      v(s.b.x, s.topB, s.b.z),
      SKIRT_COLOR,
      PLAIN_KIND,
    );
  }

  const material = createGroundMaterial(
    mood,
    { width: w, depth: d },
    map.surfaces,
    contactsOf(map),
    glows,
  );
  const mesh = new Mesh(m.build(), material);
  mesh.name = 'Ground';
  // 바닥 셰이더가 가장 비싸다. 소품을 먼저 그려 가려질 바닥은 칠하지 않는다
  mesh.renderOrder = 900;
  freeze(mesh);
  return mesh;
}

// ---------- 소품 병합 ----------

interface BodyData {
  pos: Float32Array;
  nor: Float32Array;
  /** RGBA. A는 _twinkle의 깜빡임 위상 */
  col: Float32Array;
  index: Uint32Array;
}

/**
 * 압축 glb는 속성이 정규화 정수이고 자식 노드에 양자화 해제 변환이 붙어 있다.
 * Float32로 풀고 child.matrix를 곱해 kind 노드 기준 좌표로 만든다.
 */
function bodyData(child: Mesh): BodyData {
  const g = child.geometry;
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const col = g.getAttribute('color');
  const n = pos.count;
  child.updateMatrix();
  const nm = new Matrix3().getNormalMatrix(child.matrix);
  const out: BodyData = {
    pos: new Float32Array(n * 3),
    nor: new Float32Array(n * 3),
    col: new Float32Array(n * 4).fill(1),
    index: g.index ? Uint32Array.from(g.index.array) : Uint32Array.from({ length: n }, (_, i) => i),
  };
  const t = new Vector3();
  for (let i = 0; i < n; i++) {
    t.set(pos.getComponent(i, 0), pos.getComponent(i, 1), pos.getComponent(i, 2)).applyMatrix4(
      child.matrix,
    );
    out.pos.set([t.x, t.y, t.z], i * 3);
    if (nor) {
      t.set(nor.getComponent(i, 0), nor.getComponent(i, 1), nor.getComponent(i, 2))
        .applyMatrix3(nm)
        .normalize();
      out.nor.set([t.x, t.y, t.z], i * 3);
    }
    if (col)
      for (let k = 0; k < Math.min(4, col.itemSize); k++)
        out.col[i * 4 + k] = col.getComponent(i, k);
  }
  return out;
}

function isBody(child: Object3D): boolean {
  return child.name.endsWith('_body');
}

/** 소품을 이루는 층: 빛을 받는 몸통, 계속 켜진 면, 반짝이는 전구 */
const LAYERS = ['_body', '_glow', '_twinkle'] as const;
type PropLayer = (typeof LAYERS)[number];

const layerOf = (child: Object3D): PropLayer | undefined =>
  LAYERS.find((l) => child.name.endsWith(l));

function mergeLayer(
  gltf: GLTF,
  map: MapScenery,
  props: readonly MapProp[],
  layer: PropLayer,
  material: Material,
): Mesh | null {
  // 전구 가운데는 소품 종류마다 한 번만 찾고 자리마다 옮긴다
  type Part = BodyData & { centers: Float32Array | null };
  const cache = new Map<string, Part[]>();
  const parts: { data: Part; m: Matrix4 }[] = [];
  for (const p of props) {
    let list = cache.get(p.kind);
    if (!list) {
      const node = gltf.scene.getObjectByName(p.kind);
      list = node
        ? childMeshes(node)
            .filter((c) => layerOf(c) === layer)
            .map(bodyData)
            .map((d) => ({
              ...d,
              centers: layer === '_body' ? null : islandCenters(d.pos, d.index, 0.002, BULB_MAX),
            }))
        : [];
      cache.set(p.kind, list);
    }
    const m = placement(map, p.at, p.rotY);
    for (const data of list) parts.push({ data, m });
  }
  const vertexCount = parts.reduce((s, p) => s + p.data.pos.length / 3, 0);
  const indexCount = parts.reduce((s, p) => s + p.data.index.length, 0);
  if (vertexCount === 0) return null;

  const pos = new Float32Array(vertexCount * 3);
  const nor = new Float32Array(vertexCount * 3);
  const col = new Float32Array(vertexCount * 4);
  const centers = layer === '_body' ? null : new Float32Array(vertexCount * 3);
  const index = vertexCount > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
  const t = new Vector3();
  const nm = new Matrix3();
  let vo = 0;
  let io = 0;
  for (const { data, m } of parts) {
    nm.getNormalMatrix(m);
    const n = data.pos.length / 3;
    for (let i = 0; i < n; i++) {
      t.fromArray(data.pos, i * 3)
        .applyMatrix4(m)
        .toArray(pos, (vo + i) * 3);
      t.fromArray(data.nor, i * 3)
        .applyMatrix3(nm)
        .normalize()
        .toArray(nor, (vo + i) * 3);
      if (centers && data.centers)
        t.fromArray(data.centers, i * 3)
          .applyMatrix4(m)
          .toArray(centers, (vo + i) * 3);
    }
    col.set(data.col, vo * 4);
    for (let k = 0; k < data.index.length; k++) index[io + k] = (data.index[k] ?? 0) + vo;
    vo += n;
    io += data.index.length;
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('normal', new BufferAttribute(nor, 3));
  // 몸통 재질은 알파를 투명도로 읽으므로 쓰는 층에만 남긴다
  g.setAttribute(
    'color',
    new BufferAttribute(layer === '_twinkle' ? col : dropAlpha(col), layer === '_twinkle' ? 4 : 3),
  );
  if (centers) g.setAttribute('center', new BufferAttribute(centers, 3));
  g.setIndex(new BufferAttribute(index, 1));
  g.computeBoundingSphere();
  const mesh = new Mesh(g, material);
  mesh.name = layer === '_body' ? 'PropsMerged' : `PropsMerged${layer}`;
  freeze(mesh);
  return mesh;
}

/** 이보다 큰 빛나는 면(m, 가운데에서 끝까지)은 창문·간판이라 가까이 가도 그대로 둔다 */
const BULB_MAX = 0.3;

/** 전구가 제 가운데로 오므라들 수 있게 가운데 속성을 더한다(glb 재질을 바꿔 끼우기 전에 부른다). 나머지 속성은 glb 원본과 같이 쓴다 */
function withCenters(mesh: Mesh): BufferGeometry {
  const source = mesh.geometry;
  const p = source.getAttribute('position');
  const pos = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++)
    for (let k = 0; k < 3; k++) pos[i * 3 + k] = p.getComponent(i, k);
  const index = source.index?.array ?? Uint32Array.from({ length: p.count }, (_, i) => i);
  const g = new BufferGeometry();
  for (const [name, attribute] of Object.entries(source.attributes))
    g.setAttribute(name, attribute);
  // 박승마을 장식의 전구는 색이 버텍스가 아니라 glb 재질에 있다
  if (!g.hasAttribute('color')) {
    const { r, g: green, b } = (mesh.material as MeshLambertMaterial).color;
    const col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) col.set([r, green, b], i * 3);
    g.setAttribute('color', new BufferAttribute(col, 3));
  }
  g.setIndex(source.index);
  // 압축된 좌표는 단위가 m가 아니라 -1~1이라 같은 자리로 볼 거리도 줄인다
  const largest = BULB_MAX / mesh.scale.x;
  g.setAttribute('center', new BufferAttribute(islandCenters(pos, index, 1e-4, largest), 3));
  g.boundingSphere = source.boundingSphere;
  g.boundingBox = source.boundingBox;
  return g;
}

function dropAlpha(rgba: Float32Array): Float32Array {
  const out = new Float32Array((rgba.length / 4) * 3);
  for (let i = 0; i * 4 < rgba.length; i++) out.set(rgba.subarray(i * 4, i * 4 + 3), i * 3);
  return out;
}

// 잎이 바람에 흔들리는 소품
const LEAFY: ReadonlySet<PropKind> = new Set(['tree', 'pine']);

/** 맵의 모든 빛나는 덩어리 자리(빛 번짐용) */
function mapGlowSpots(gltf: GLTF, map: MapScenery): GlowSpot[] {
  const local = new Map<string, GlowSpot[]>();
  const at = new Vector3();
  return map.props.flatMap((p) => {
    let spots = local.get(p.kind);
    if (!spots) {
      const node = gltf.scene.getObjectByName(p.kind);
      spots = (node ? childMeshes(node) : []).flatMap((c) => {
        const layer = layerOf(c);
        if (layer !== '_glow' && layer !== '_twinkle') return [];
        const d = bodyData(c);
        return glowSpots(d.pos, d.col, d.index, layer === '_twinkle');
      });
      local.set(p.kind, spots);
    }
    const m = placement(map, p.at, p.rotY);
    return spots.map((s) => {
      at.set(s.x, s.y, s.z).applyMatrix4(m);
      return { ...s, x: at.x, y: at.y, z: at.z };
    });
  });
}

/** 반투명해질 수 있는 소품 → 그 소품을 이루는 메시들. 몸통과 글자 면을 놓을 때 채운다 */
type FadeParts = ReadonlyMap<MapProp, FadePart[]>;

function instanceBodies(
  gltf: GLTF,
  map: MapScenery,
  kind: PropKind,
  props: readonly MapProp[],
  materials: Readonly<Record<PropLayer, Material>>,
  fadeParts: FadeParts,
): Mesh[] {
  const node = gltf.scene.getObjectByName(kind);
  if (!node) return [];
  const out: Mesh[] = [];
  for (const child of childMeshes(node)) {
    const layer = layerOf(child);
    if (!layer || (layer !== '_body' && !PROP_FADES[kind])) continue;
    child.updateMatrix();
    const geometry = layer === '_body' ? child.geometry : withCenters(child);
    const im = new InstancedMesh(geometry, materials[layer], props.length);
    im.name = `Props_${kind}`;
    props.forEach((prop, i) => {
      const m = placement(map, prop.at, prop.rotY).multiply(child.matrix);
      im.setMatrixAt(i, m);
      fadeParts.get(prop)?.push(instancePart(im, i, m));
    });
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
    freeze(im);
    out.push(im);
  }
  return out;
}

/** 반투명해지지 않는 소품 하나의 가리는 면(그리는 메시가 합쳐져 있어도 소품마다 잰다) */
function propBlockers(gltf: GLTF, map: MapScenery, prop: MapProp): Blocker[] {
  const node = gltf.scene.getObjectByName(prop.kind);
  if (!node) return [];
  return childMeshes(node)
    .filter(isBody)
    .map((child) => {
      child.updateMatrix();
      return createBlocker(
        child.geometry,
        placement(map, prop.at, prop.rotY).multiply(child.matrix),
      );
    });
}

// ---------- 글자·사진 면 ----------

interface FaceMaterials {
  get(node: SignFaceNode, text?: string): MeshBasicMaterial;
  photo(): MeshBasicMaterial | null;
}

function faceMaterials(anisotropy: number, photo: Texture | null): FaceMaterials {
  const made = new Map<string, MeshBasicMaterial>();
  let photoMat: MeshBasicMaterial | null = null;
  return {
    get(node, text) {
      const key = `${node}|${text ?? ''}`;
      let mat = made.get(key);
      if (!mat) {
        mat = new MeshBasicMaterial({ map: createSignTexture(signSpec(node, text), anisotropy) });
        mat.name = key;
        made.set(key, mat);
      }
      return mat;
    },
    photo() {
      if (!photo) return null;
      photoMat ??= new MeshBasicMaterial({ map: photo });
      return photoMat;
    },
  };
}

/** 소품 하나의 글자·사진 면을 따로 메시로(텍스처가 달라 병합하지 않는다) */
function placeFaces(
  gltf: GLTF,
  map: BuildableMap,
  prop: MapProp,
  faces: FaceMaterials,
  parent: Object3D,
  fadeParts: FadeParts,
): void {
  const node = gltf.scene.getObjectByName(prop.kind);
  if (!node) return;
  const p = placement(map, prop.at, prop.rotY);
  for (const child of childMeshes(node)) {
    let mat: MeshBasicMaterial | null = null;
    if (child.name === 'billboard_photo') mat = faces.photo();
    else if (child.name === 'minigame_gate_sign') {
      const id = 'minigameEntrances' in map ? gateMinigame(map, prop) : null;
      mat = faces.get('minigame_gate_sign', id ? MINIGAMES[id].name : '');
    } else if (isSignFaceNode(child.name)) mat = faces.get(child.name);
    if (!mat) continue;
    child.updateMatrix();
    const mesh = new Mesh(child.geometry, mat);
    mesh.name = child.name;
    mesh.matrix.copy(p).multiply(child.matrix);
    mesh.matrix.decompose(mesh.position, mesh.quaternion, mesh.scale);
    mesh.matrixAutoUpdate = false;
    parent.add(mesh);
    fadeParts.get(prop)?.push(meshPart(mesh, true));
  }
}

// ---------- 입구·포털 표시 ----------

/** 바닥의 색 고리 + 위로 옅어지는 빛기둥(반투명, 조명 없음). 밝은 바닥에서도 색이 보이게 가산 혼합은 쓰지 않는다 */
function markerGeometry(): BufferGeometry {
  const ring = new RingGeometry(0.9, 1.35, 32, 1);
  ring.rotateX(-Math.PI / 2);
  ring.translate(0, 0.02, 0);
  const beam = new CylinderGeometry(1.1, 1.1, 2.4, 32, 1, true);
  beam.translate(0, 1.2, 0);
  const paint = (g: BufferGeometry, alpha: (y: number) => number) => {
    const p = g.getAttribute('position');
    const c = new Float32Array(p.count * 4);
    for (let i = 0; i < p.count; i++) c.set([1, 1, 1, alpha(p.getY(i))], i * 4);
    g.setAttribute('color', new BufferAttribute(c, 4));
  };
  paint(ring, () => 0.85);
  paint(beam, (y) => (y < 0.1 ? 0.32 : 0));
  const merged = mergeGeometries([ring, beam]);
  ring.dispose();
  beam.dispose();
  return merged;
}

function markerMaterial(color: string): MeshBasicMaterial {
  const m = new MeshBasicMaterial({
    color,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    fog: false,
  });
  // 옅은 빛기둥이라 앞뒷면 순서가 티 나지 않는다: 반투명 양면의 두 번 그리기를 한 번으로
  m.forceSinglePass = true;
  return m;
}

// ---------- 조립 ----------

/** 맵 짓기를 여러 조각으로 나눠 불러오는 화면과 입력이 오래 멈추지 않게 한다 */
const breathe = () => new Promise<void>((done) => setTimeout(done));

export async function buildMap(
  engine: Engine,
  base: BuildableMap,
  /** 친구 마을에만 있는 것(집의 문패와 문 앞 표시, 분신 씅질이 아치)을 함께 짓는다 */
  { friendVillage = false }: { friendVillage?: boolean } = {},
): Promise<MapView> {
  const cloneGate = friendVillage && 'cloneGate' in base ? base.cloneGate : undefined;
  const map: BuildableMap = cloneGate
    ? { ...base, props: [...base.props, { kind: 'clone_gate', ...cloneGate }] }
    : base;
  const url = propsUrl(map);
  const village = 'portals' in map ? map : null;
  const [gltf, photo] = await Promise.all([
    acquireProps(url),
    map.props.some((p) => p.kind === 'billboard')
      ? new TextureLoader().loadAsync(PHOTO_URL).catch(() => null)
      : Promise.resolve(null),
  ]);
  if (photo) {
    photo.flipY = false;
    photo.colorSpace = SRGBColorSpace;
  }
  gltf.scene.updateMatrixWorld(true);
  const anisotropy = Math.min(4, engine.renderer.capabilities.getMaxAnisotropy());

  const mood = moodOf(map.id);
  const root = new Group();
  root.name = `Map_${map.id}`;
  // 낮 맵은 번짐이 없어 자리를 찾지 않는다
  const glows = mood.glow.halo > 0 ? mapGlowSpots(gltf, map) : [];
  await breathe();
  root.add(createSkyDome(), buildGround(map, mood, glows));
  await breathe();
  markStatic(root);

  // 모든 소품 몸통이 같이 쓰는 재질: 흰색 × 버텍스 컬러(Lambert가 폰에서 Standard보다 싸다)
  const propMat = new MeshLambertMaterial({ vertexColors: true });
  propMat.name = 'PropColorLambert';
  const layers: Record<PropLayer, Material> = {
    _body: propMat,
    _glow: new GlowMaterial({ vertexColors: true }),
    _twinkle: new TwinkleMaterial({ vertexColors: true }),
  };
  // 한 재질을 일반 메시와 인스턴스 메시가 같이 쓰면 three가 매 프레임 셰이더 키를 다시 만든다
  const repeated: Record<PropLayer, Material> = {
    _body: propMat.clone(),
    _glow: new GlowMaterial({ vertexColors: true }),
    _twinkle: new TwinkleMaterial({ vertexColors: true }),
  };
  const leafy = { ...repeated, _body: new LeafMaterial({ vertexColors: true }) };
  const batches = planPropBatches(map.props);
  const fadeParts: FadeParts = new Map(
    map.props.filter((p) => PROP_FADES[p.kind]).map((p) => [p, []]),
  );
  // 빛나는 층은 몸통을 인스턴싱하는 소품 것까지 한 메시로 합친다. 하나씩 숨겨야 하는(반투명해지는) 소품만 따로 둔다
  const steady = batches.instanced.filter((b) => !PROP_FADES[b.kind]).flatMap((b) => b.props);
  for (const layer of LAYERS) {
    // 모닥불의 불꽃은 glb의 굳은 모양 대신 움직이는 것(createCampfire)을 그린다
    const props =
      layer === '_body'
        ? batches.merged
        : [...batches.merged, ...steady].filter((p) => p.kind !== 'campfire');
    const merged = mergeLayer(gltf, map, props, layer, layers[layer]);
    if (merged) root.add(merged);
    await breathe();
  }
  for (const b of batches.instanced)
    root.add(
      ...instanceBodies(
        gltf,
        map,
        b.kind,
        b.props,
        LEAFY.has(b.kind) ? leafy : repeated,
        fadeParts,
      ),
    );

  for (const p of map.props) {
    if (p.kind !== 'campfire') continue;
    const fire = createCampfire();
    fire.position.set(p.at.x, groundHeight(map, p.at), p.at.z);
    root.add(fire);
  }

  const swings = village && createSwings(village, gltf, propMat);
  if (swings) {
    markMoving(swings.root);
    root.add(swings.root);
  }

  const halos = createHalos(glows);
  if (halos) root.add(halos);

  const faces = faceMaterials(anisotropy, photo);
  const faceGroup = new Group();
  faceGroup.name = 'Faces';
  for (const p of [...batches.merged, ...batches.instanced.flatMap((b) => b.props)])
    placeFaces(gltf, map, p, faces, faceGroup, fadeParts);
  root.add(faceGroup);

  // 포털: 표지판(몸통·글자)과 바닥 표시를 한 그룹으로 켜고 끈다
  const portalGroup = new Group();
  portalGroup.name = 'Portal';
  for (const p of batches.portal) {
    portalGroup.add(...instanceBodies(gltf, map, p.kind, [p], repeated, fadeParts));
    placeFaces(gltf, map, p, faces, portalGroup, fadeParts);
  }

  const markerGeo = markerGeometry();
  const entranceMat = markerMaterial(ENTRANCE_COLOR);
  const portalMat = markerMaterial(PORTAL_COLOR);
  const eventMat = markerMaterial(EVENT_PORTAL_COLOR);
  const cloneMat = markerMaterial(CLONE_GATE_COLOR);
  const gates = village?.minigameEntrances ?? [];
  if (gates.length > 0) {
    const entrances = new InstancedMesh(markerGeo, entranceMat, gates.length);
    entrances.name = 'EntranceMarkers';
    const m = new Matrix4();
    gates.forEach((e, i) => entrances.setMatrixAt(i, placement(map, e.at, 0, m)));
    entrances.computeBoundingSphere();
    entrances.renderOrder = 2;
    freeze(entrances);
    root.add(entrances);
  }
  if (cloneGate) {
    const mark = new Mesh(markerGeo, cloneMat);
    mark.name = 'CloneGateMarker';
    mark.position.set(cloneGate.at.x, groundHeight(map, cloneGate.at), cloneGate.at.z);
    mark.renderOrder = 2;
    freeze(mark);
    root.add(mark);
  }
  const eventMarks = new Map<PortalMap, Mesh>();
  for (const portal of village?.portals ?? []) {
    const mark = new Mesh(markerGeo, portal.event ? eventMat : portalMat);
    mark.name = portal.event ? 'EventPortalMarker' : 'PortalMarker';
    mark.position.set(portal.at.x, groundHeight(map, portal.at), portal.at.z);
    mark.renderOrder = 2;
    freeze(mark);
    if (portal.event) {
      mark.visible = false;
      eventMarks.set(portal.to, mark);
      root.add(mark);
    } else portalGroup.add(mark);
  }
  portalGroup.visible = false;
  root.add(portalGroup);

  await breathe();
  const fadeTargets: FadeTarget[] = [...fadeParts].map(([prop, parts]) => {
    const parent = batches.portal.includes(prop) ? portalGroup : root;
    const overhead = OVERHEAD.has(prop.kind);
    // 게임 맵에서는 옅게만 남아도 검은 씅질이가 흐려진다. 벽은 바깥에서 안 보여 그대로 둔다
    const vanishNear = village ? VANISH_NEAR.has(prop.kind) : !prop.kind.startsWith('clone_wall');
    return { parent, blockers: blockersOf(parent, parts), parts, overhead, vanishNear };
  });

  const plates =
    friendVillage && village && village.houses.length > 0
      ? createHousePlates(village, { geometry: markerGeo, material: portalMat }, anisotropy)
      : null;
  if (plates) {
    root.add(plates.root);
    // 집 소품은 집 번호와 같은 순서다. 문패는 없을 때도 있어 가리는 것(blockers)에는 넣지 않는다
    const houseProps = map.props.filter((p) => p.kind.startsWith('house_'));
    houseProps.forEach((p, i) => fadeParts.get(p)?.push(...(plates.parts[i] ?? [])));
  }

  // 장식: glb 노드를 복제해 자리에 두고 숨겨 둔다(몸통 재질만 Lambert로 바꾼다)
  const decorations = new Map<string, Object3D>();
  const decoGroup = new Group();
  decoGroup.name = 'Decorations';
  for (const def of VILLAGE_DECORATIONS) {
    const at = village?.decorationSlots[def.slot];
    const node = gltf.scene.getObjectByName(def.id);
    if (!at || !node) continue;
    const deco = node.clone();
    for (const child of childMeshes(deco)) {
      const layer = layerOf(child);
      if (layer) {
        if (layer !== '_body') child.geometry = withCenters(child);
        child.material = layers[layer];
      } else if (isSignFaceNode(child.name)) child.material = faces.get(child.name);
    }
    deco.position.set(at.x, groundHeight(map, at), at.z);
    deco.visible = false;
    decorations.set(def.id, deco);
    const parts = childMeshes(deco).map((child) => meshPart(child, isSignFaceNode(child.name)));
    const blockers = blockersOf(deco, parts);
    // 전광판 위에 얹힌 왕관은 전광판이 옅어질 때 같이 옅어져야 혼자 떠 보이지 않는다
    if (def.id === 'deco_5')
      for (const [prop, own] of fadeParts)
        if (prop.kind === 'billboard') blockers.push(...blockersOf(root, own));
    fadeTargets.push({ parent: deco, blockers, parts });
    decoGroup.add(deco);
  }
  root.add(decoGroup);
  const fader = createPropFader(fadeTargets, !village);
  const steadyBlockers = map.props
    .filter((p) => !PROP_FADES[p.kind])
    .flatMap((p) => propBlockers(gltf, map, p));
  const solids: Blocker[] = [];

  const background = horizonColor(mood);
  const fog = moodFog(mood);
  let clock = 0;
  let disposed = false;

  return {
    root,
    background,
    mood,
    fog,
    setDecorations(ids) {
      const on = new Set(ids);
      for (const [id, obj] of decorations) obj.visible = on.has(id);
    },
    decoration: (id) => decorations.get(id),
    fader,
    solids() {
      solids.length = 0;
      solids.push(...steadyBlockers);
      fader.addSolids(solids);
      return solids;
    },
    setOpenPortals(open) {
      portalGroup.visible = village?.portals.some((p) => !p.event && open.includes(p.to)) ?? false;
      for (const [to, mark] of eventMarks) mark.visible = open.includes(to);
    },
    setResidents(residents) {
      plates?.setResidents(residents);
    },
    setSwingRiders: (keys) => swings?.setRiders(keys),
    swingSeat: (key, out) => swings?.seat(key, out) ?? false,
    update(dtMs) {
      swings?.update(dtMs);
      clock += dtMs;
      const k = 0.8 + 0.2 * Math.sin(clock / 400);
      entranceMat.opacity = k;
      portalMat.opacity = k;
      eventMat.opacity = k;
      cloneMat.opacity = k;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      fader.dispose();
      plates?.dispose();
      // 숨긴 장식·포털도 root 아래에 있어 함께 해제된다. glb 원본 지오메트리는 공유 표시라 건너뛴다
      disposeObject(root);
      markerGeo.dispose();
      eventMat.dispose();
      cloneMat.dispose();
      // 이 맵에 그 층이 없으면 어느 메시에도 달리지 않은 재질이다
      for (const m of [...Object.values(layers), ...Object.values(repeated), leafy._body])
        m.dispose();
      photo?.dispose();
      decorations.clear();
      releaseProps(url);
    },
  };
}

/** 반전 연출용 101동 아파트 한 동(몸통 + "101" 표지). 원점 = 바닥 가운데, 앞 = +Z */
export interface Landmark {
  readonly root: Group;
  /** 소품 키(m, 배율 적용 전) */
  readonly height: number;
  dispose(): void;
}

/**
 * 101동 소품 glb의 `apt_101` 노드로 아파트를 만든다. glb는 101동 맵 뷰와 참조 수로 함께 쓰여
 * 연출 뒤 101동으로 넘어가도 다시 받지 않고, 둘 다 해제되면 캐시에서 내린다
 */
export async function buildApartment(engine: Engine): Promise<Landmark> {
  const url = propsUrl(MAPS.dong101);
  const gltf = await acquireProps(url);
  gltf.scene.updateMatrixWorld(true);
  const node = gltf.scene.getObjectByName('apt_101');
  const root = new Group();
  root.name = 'Apartment101';
  const body = new MeshLambertMaterial({ vertexColors: true });
  const anisotropy = Math.min(4, engine.renderer.capabilities.getMaxAnisotropy());
  for (const child of node ? childMeshes(node) : []) {
    const mat: Material | null = isBody(child)
      ? body
      : isSignFaceNode(child.name)
        ? new MeshBasicMaterial({ map: createSignTexture(signSpec(child.name), anisotropy) })
        : null;
    if (!mat) continue;
    child.updateMatrix();
    const mesh = new Mesh(child.geometry, mat);
    mesh.name = child.name;
    mesh.matrix.copy(child.matrix);
    mesh.matrix.decompose(mesh.position, mesh.quaternion, mesh.scale);
    root.add(mesh);
  }
  let disposed = false;
  return {
    root,
    height: PROP_FOOTPRINTS.apt_101.h,
    dispose() {
      if (disposed) return;
      disposed = true;
      root.removeFromParent();
      // glb 원본 지오메트리는 공유 표시라 건너뛰고 재질·글자 텍스처만 해제된다
      disposeObject(root);
      releaseProps(url);
    },
  };
}
