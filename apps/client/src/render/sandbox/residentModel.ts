import {
  Bone,
  BufferAttribute,
  BufferGeometry,
  Color,
  Matrix3,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  SkinnedMesh,
  Vector3,
  type Material,
  type Object3D,
} from 'three';
import {
  DEFAULT_OUTFIT,
  OUTFIT_ITEMS,
  type GarmentShape,
  type HatShape,
  type Outfit,
  type OutfitItemDef,
} from '@psv/shared';
import type { GLTF } from '../assets';
import { markShared } from '../dispose';

/**
 * 주민 glb는 파츠가 20개 넘는 메시라 주민 하나가 드로우콜 십수 개를 쓴다.
 * 여기서는 보이는 파츠만 골라 스킨 메시 하나(재질 하나, 색은 버텍스 컬러)로 합쳐 주민 하나 = 드로우콜 하나로 만든다.
 */

export type ResidentMaterialName = 'Skin' | 'Hair' | 'Face' | 'Top' | 'Bottom' | 'Shoes' | 'Hat';

const ALWAYS_VISIBLE = [
  'Head',
  'Hair',
  'Face',
  'Torso',
  'Hips',
  'ArmL',
  'ArmR',
  'LegL',
  'LegR',
  'ShoeL',
  'ShoeR',
] as const;

export interface OutfitLook {
  top: { shape: GarmentShape; color: string };
  bottom: { shape: GarmentShape; color: string };
  hat: { shape: HatShape; color: string } | null;
  /** 옷 재질 색(`#rrggbb`) */
  colors: { Top: string; Bottom: string; Hat?: string };
}

function item(id: string | null, slot: OutfitItemDef['slot']): OutfitItemDef | undefined {
  return OUTFIT_ITEMS.find((i) => i.id === id && i.slot === slot);
}

/** 옷 id → 파츠 모양·색. 모르는 id는 기본 옷(모자는 없음)으로 본다 */
export function outfitLook(outfit: Outfit): OutfitLook {
  const top = item(outfit.top, 'top') ?? item(DEFAULT_OUTFIT.top, 'top');
  const bottom = item(outfit.bottom, 'bottom') ?? item(DEFAULT_OUTFIT.bottom, 'bottom');
  const hat = item(outfit.hat, 'hat');
  const garment = (i: OutfitItemDef | undefined) =>
    i && i.slot !== 'hat'
      ? { shape: i.shape, color: i.color }
      : { shape: 'long' as const, color: '#ffffff' };
  const t = garment(top);
  const b = garment(bottom);
  const h = hat && hat.slot === 'hat' ? { shape: hat.shape, color: hat.color } : null;
  return {
    top: t,
    bottom: b,
    hat: h,
    colors: { Top: t.color, Bottom: b.color, ...(h ? { Hat: h.color } : {}) },
  };
}

/** 이 옷차림에서 보이는 파츠 노드 이름 */
export function visibleParts(look: OutfitLook): string[] {
  const parts: string[] = [...ALWAYS_VISIBLE];
  for (const s of ['L', 'R']) {
    parts.push(look.top.shape === 'long' ? `Sleeve${s}` : `SleeveShort${s}`);
    parts.push(look.bottom.shape === 'long' ? `Pants${s}` : `PantsShort${s}`);
  }
  if (look.hat) parts.push(`Hat_${look.hat.shape}`);
  return parts;
}

interface PartData {
  material: string;
  pos: Float32Array;
  nor: Float32Array;
  /** 버텍스 컬러(Face의 눈·입). 없으면 null = 흰색 */
  col: Float32Array | null;
  skinIndex: Uint16Array;
  skinWeight: Float32Array;
  index: Uint32Array;
}

export interface ResidentTemplate {
  /** 리그 루트(glb의 `Resident` 노드). 복제해서 쓴다 */
  readonly rig: Object3D;
  readonly boneNames: readonly string[];
  readonly parts: ReadonlyMap<string, PartData>;
  /** glb 재질 색(선형). 옷 재질은 주민마다 바뀐다 */
  readonly baseColors: ReadonlyMap<string, Color>;
}

const templates = new WeakMap<GLTF, ResidentTemplate>();

function partData(mesh: Mesh, toRig: Matrix4, boneIndex: ReadonlyMap<string, number>): PartData {
  const g = mesh.geometry;
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const col = g.getAttribute('color');
  const n = pos.count;
  const world = new Matrix4().multiplyMatrices(toRig, mesh.matrixWorld);
  const nm = new Matrix3().getNormalMatrix(world);
  const out: PartData = {
    material: (mesh.material as Material).name,
    pos: new Float32Array(n * 3),
    nor: new Float32Array(n * 3),
    col: col ? new Float32Array(n * 3) : null,
    skinIndex: new Uint16Array(n * 4),
    skinWeight: new Float32Array(n * 4),
    index: g.index ? Uint32Array.from(g.index.array) : Uint32Array.from({ length: n }, (_, i) => i),
  };
  const v = new Vector3();
  const skinned = mesh instanceof SkinnedMesh ? mesh : null;
  const si = skinned ? g.getAttribute('skinIndex') : null;
  const sw = skinned ? g.getAttribute('skinWeight') : null;
  // 뼈에 붙은 단단한 파츠는 부모 뼈 하나에 가중치 1
  const rigidBone = boneIndex.get(mesh.parent?.name ?? '') ?? 0;
  for (let i = 0; i < n; i++) {
    v.set(pos.getComponent(i, 0), pos.getComponent(i, 1), pos.getComponent(i, 2));
    if (skinned) {
      // 휴지 자세에서 스킨을 적용한 위치(바인드 자세와 휴지 자세가 달라도 맞게)
      skinned.applyBoneTransform(i, v);
    }
    v.applyMatrix4(world).toArray(out.pos, i * 3);
    if (nor) {
      v.set(nor.getComponent(i, 0), nor.getComponent(i, 1), nor.getComponent(i, 2))
        .applyMatrix3(nm)
        .normalize();
      v.toArray(out.nor, i * 3);
    }
    if (col && out.col)
      out.col.set([col.getComponent(i, 0), col.getComponent(i, 1), col.getComponent(i, 2)], i * 3);
    if (skinned && si && sw) {
      for (let k = 0; k < 4; k++) {
        const bone = skinned.skeleton.bones[si.getComponent(i, k)];
        out.skinIndex[i * 4 + k] = boneIndex.get(bone?.name ?? '') ?? 0;
        out.skinWeight[i * 4 + k] = sw.getComponent(i, k);
      }
    } else {
      out.skinIndex[i * 4] = rigidBone;
      out.skinWeight[i * 4] = 1;
    }
  }
  return out;
}

/** glb에서 파츠별 정점(리그 루트 기준, Float32)과 뼈 순서를 한 번만 뽑아 둔다 */
export function residentTemplate(gltf: GLTF): ResidentTemplate {
  const hit = templates.get(gltf);
  if (hit) return hit;
  const rig = gltf.scene.getObjectByName('Resident') ?? gltf.scene;
  gltf.scene.updateMatrixWorld(true);
  // 스킨 위치를 applyBoneTransform으로 구하려면 스켈레톤 행렬이 휴지 자세여야 한다
  const toRig = new Matrix4().copy(rig.parent?.matrixWorld ?? new Matrix4()).invert();

  const boneNames: string[] = [];
  rig.traverse((o) => {
    if (o instanceof Bone) boneNames.push(o.name);
  });
  const boneIndex = new Map(boneNames.map((n, i) => [n, i]));

  const parts = new Map<string, PartData>();
  const baseColors = new Map<string, Color>();
  rig.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const mat = o.material as MeshLambertMaterial;
    if (!baseColors.has(mat.name)) baseColors.set(mat.name, mat.color.clone());
    parts.set(o.name, partData(o, toRig, boneIndex));
  });
  const t: ResidentTemplate = { rig, boneNames, parts, baseColors };
  templates.set(gltf, t);
  return t;
}

/** near = 원래 모양, far = 깎은 모서리를 접은 모양, shadow = far에서 얼굴을 뺀 것 */
export type ResidentDetail = 'near' | 'far' | 'shadow';

const LIMB = /^(Arm|Leg|Sleeve|Pants)/;
// 팔다리의 깎은 모서리는 이보다 짧고, 마디 길이는 이보다 길다(m)
const LIMB_BEVEL = 0.05;
const COVER_SLACK = 0.002;
const farParts = new WeakMap<PartData, PartData>();

/** 깎은 모서리의 꼭짓점들을 바깥 모서리 하나로 모으고 납작해진 면을 버린다. 윤곽은 그대로다 */
function foldBevels(name: string, p: PartData): PartData {
  const hit = farParts.get(p);
  if (hit) return hit;
  const n = p.pos.length / 3;
  const at = (i: number, k: number) => p.pos[i * 3 + k] ?? 0;
  const corner = (t: number) => p.index[t] ?? 0;
  const sets = () => {
    const parent = Array.from({ length: n }, (_, i) => i);
    const find = (i: number): number => {
      let r = i;
      while (parent[r] !== r) r = parent[r] ?? r;
      parent[i] = r;
      return r;
    };
    return { find, join: (a: number, b: number) => void (parent[find(a)] = find(b)) };
  };
  const folded = sets();
  const pieces = sets();
  // 면마다 꼭짓점이 따로라서 같은 자리끼리 먼저 묶는다
  const seen = new Map<string, number>();
  const uses = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    const key = [0, 1, 2].map((k) => Math.round(at(i, k) * 2000)).join();
    const same = seen.get(key);
    if (same === undefined) seen.set(key, i);
    else {
      folded.join(i, same);
      pieces.join(i, same);
    }
  }
  for (const i of p.index) uses[i] = (uses[i] ?? 0) + 1;
  for (let t = 0; t < p.index.length; t += 3) {
    const tri = [corner(t), corner(t + 1), corner(t + 2)] as const;
    // 상자 모서리의 작은 세모만 꼭짓점을 이웃 면과 나눠 쓰지 않는다
    const isCorner = tri.every((i) => uses[i] === 1);
    for (let e = 0; e < 3; e++) {
      const a = corner(t + e);
      const b = corner(t + ((e + 1) % 3));
      pieces.join(a, b);
      const length = Math.hypot(at(a, 0) - at(b, 0), at(a, 1) - at(b, 1), at(a, 2) - at(b, 2));
      if (LIMB.test(name) ? length < LIMB_BEVEL : isCorner) folded.join(a, b);
    }
  }
  const middle = new Map<number, { sum: [number, number, number]; n: number }>();
  for (let i = 0; i < n; i++) {
    const m = middle.get(pieces.find(i)) ?? { sum: [0, 0, 0], n: 0 };
    middle.set(pieces.find(i), m);
    for (const k of [0, 1, 2] as const) m.sum[k] += at(i, k);
    m.n++;
  }
  const pos = p.pos.slice();
  const outer = new Map<number, [number, number, number]>();
  for (let i = 0; i < n; i++) {
    const m = middle.get(pieces.find(i));
    const o = outer.get(folded.find(i)) ?? [at(i, 0), at(i, 1), at(i, 2)];
    outer.set(folded.find(i), o);
    for (const k of [0, 1, 2] as const) {
      const c = m ? m.sum[k] / m.n : 0;
      if (Math.abs(at(i, k) - c) > Math.abs(o[k] - c)) o[k] = at(i, k);
    }
  }
  // 무릎처럼 다른 뼈를 따르던 꼭짓점이 한데 접히면 굽힐 때 벌어지므로 뼈 가중치도 하나로 고른다
  const pulls = new Map<number, Map<number, number>>();
  for (let i = 0; i < n * 4; i++) {
    const weight = p.skinWeight[i] ?? 0;
    if (weight === 0) continue;
    const key = folded.find(i >> 2);
    const pull = pulls.get(key) ?? new Map<number, number>();
    pulls.set(key, pull);
    const bone = p.skinIndex[i] ?? 0;
    pull.set(bone, (pull.get(bone) ?? 0) + weight);
  }
  const skinIndex = new Uint16Array(n * 4);
  const skinWeight = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    pos.set(outer.get(folded.find(i)) ?? [], i * 3);
    const top = [...(pulls.get(folded.find(i)) ?? [])].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const total = top.reduce((sum, [, w]) => sum + w, 0);
    top.forEach(([bone, w], k) => {
      skinIndex[i * 4 + k] = bone;
      skinWeight[i * 4 + k] = w / total;
    });
  }
  const index: number[] = [];
  for (let t = 0; t < p.index.length; t += 3) {
    const tri = [corner(t), corner(t + 1), corner(t + 2)] as const;
    if (new Set(tri.map(folded.find)).size === 3) index.push(...tri);
  }
  const far = keepUsed({ ...p, pos, skinIndex, skinWeight, index: Uint32Array.from(index) });
  farParts.set(p, far);
  return far;
}

/** 면이 쓰지 않는 꼭짓점을 버린다 */
function keepUsed(p: PartData): PartData {
  const used = [...new Set(p.index)];
  const to = new Map(used.map((from, i) => [from, i]));
  const pick = <T extends Float32Array | Uint16Array>(src: T, size: number): T => {
    const out = new (src.constructor as new (n: number) => T)(used.length * size);
    used.forEach((from, i) => out.set(src.subarray(from * size, (from + 1) * size), i * size));
    return out;
  };
  return {
    material: p.material,
    pos: pick(p.pos, 3),
    nor: pick(p.nor, 3),
    col: p.col && pick(p.col, 3),
    skinIndex: pick(p.skinIndex, 4),
    skinWeight: pick(p.skinWeight, 4),
    index: p.index.map((i) => to.get(i) ?? 0),
  };
}

/** 소매·바지에 통째로 덮여 보일 일이 없는 팔다리 면을 뺀다 */
function uncovered(t: ResidentTemplate, name: string, p: PartData, look: OutfitLook): PartData {
  const limb = /^(Arm|Leg)([LR])$/.exec(name);
  if (!limb) return p;
  const [, kind, side = ''] = limb;
  const long = (kind === 'Leg' ? look.bottom : look.top).shape === 'long';
  const cover = `${kind === 'Leg' ? 'Pants' : 'Sleeve'}${long ? '' : 'Short'}${side}`;
  const cloth = t.parts.get(cover);
  if (!cloth) return p;
  let hem = Infinity;
  for (let i = 1; i < cloth.pos.length; i += 3) hem = Math.min(hem, cloth.pos[i] ?? hem);
  hem += COVER_SLACK;
  const index: number[] = [];
  for (let k = 0; k < p.index.length; k += 3) {
    const tri = p.index.subarray(k, k + 3);
    if (tri.some((i) => (p.pos[i * 3 + 1] ?? 0) < hem)) index.push(...tri);
  }
  return keepUsed({ ...p, index: Uint32Array.from(index) });
}

/** 오른팔과 소매만 합친 휴지 자세의 지오메트리(뼈 없이 쓴다) */
export function armGeometry(t: ResidentTemplate, look: OutfitLook): BufferGeometry {
  const g = buildResidentGeometry(t, look, 'near', /^(Arm|Sleeve|SleeveShort)R$/);
  g.deleteAttribute('skinIndex');
  g.deleteAttribute('skinWeight');
  return g;
}

/** 보이는 파츠를 합친 지오메트리(only를 주면 이름이 맞는 것만). 옷 색은 버텍스 컬러로 굽는다(주민마다 하나) */
export function buildResidentGeometry(
  t: ResidentTemplate,
  look: OutfitLook,
  detail: ResidentDetail = 'near',
  only?: RegExp,
): BufferGeometry {
  const parts: PartData[] = [];
  for (const name of visibleParts(look)) {
    const part = t.parts.get(name);
    if (!part || (detail === 'shadow' && name === 'Face') || only?.test(name) === false) continue;
    parts.push(uncovered(t, name, detail === 'near' ? part : foldBevels(name, part), look));
  }
  const vcount = parts.reduce((s, p) => s + p.pos.length / 3, 0);
  const icount = parts.reduce((s, p) => s + p.index.length, 0);
  const pos = new Float32Array(vcount * 3);
  const nor = new Float32Array(vcount * 3);
  const col = new Float32Array(vcount * 3);
  const skinIndex = new Uint16Array(vcount * 4);
  const skinWeight = new Float32Array(vcount * 4);
  const index = vcount > 65535 ? new Uint32Array(icount) : new Uint16Array(icount);

  const outfitColor = new Map<string, Color>();
  for (const [name, hex] of Object.entries(look.colors)) outfitColor.set(name, new Color(hex));
  let vo = 0;
  let io = 0;
  for (const p of parts) {
    const n = p.pos.length / 3;
    pos.set(p.pos, vo * 3);
    nor.set(p.nor, vo * 3);
    skinIndex.set(p.skinIndex, vo * 4);
    skinWeight.set(p.skinWeight, vo * 4);
    const c = outfitColor.get(p.material) ?? t.baseColors.get(p.material) ?? new Color(1, 1, 1);
    for (let i = 0; i < n; i++) {
      const k = (vo + i) * 3;
      col[k] = c.r * (p.col?.[i * 3] ?? 1);
      col[k + 1] = c.g * (p.col?.[i * 3 + 1] ?? 1);
      col[k + 2] = c.b * (p.col?.[i * 3 + 2] ?? 1);
    }
    for (let k = 0; k < p.index.length; k++) index[io + k] = (p.index[k] ?? 0) + vo;
    vo += n;
    io += p.index.length;
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('normal', new BufferAttribute(nor, 3));
  g.setAttribute('color', new BufferAttribute(col, 3));
  g.setAttribute('skinIndex', new BufferAttribute(skinIndex, 4));
  g.setAttribute('skinWeight', new BufferAttribute(skinWeight, 4));
  g.setIndex(new BufferAttribute(index, 1));
  return g;
}

/** 리그(뼈·자국 표식 노드)만 복제한다. 메시는 buildResidentGeometry로 따로 만든다 */
export function cloneRig(node: Object3D): Object3D {
  const copy = node.clone(false);
  for (const c of node.children) if (!(c instanceof Mesh)) copy.add(cloneRig(c));
  return copy;
}

let sharedMaterial: MeshLambertMaterial | null = null;

/** 모든 주민이 같이 쓰는 재질(색은 버텍스 컬러). 앱 내내 둔다 */
export function residentMaterial(): MeshLambertMaterial {
  if (!sharedMaterial) {
    sharedMaterial = new MeshLambertMaterial({ vertexColors: true });
    sharedMaterial.name = 'ResidentMerged';
    // 우리 빛 청크가 주민에게만 채움빛을 더한다
    sharedMaterial.defines = { PSV_PERSON: '' };
    markShared(sharedMaterial);
  }
  return sharedMaterial;
}
