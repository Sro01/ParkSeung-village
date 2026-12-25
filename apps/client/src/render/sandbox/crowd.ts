import type { Vector3 } from 'three';
import {
  Bone,
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Group,
  Matrix4,
  Skeleton,
  SkinnedMesh,
  Sphere,
  type Frustum,
  type Object3D,
} from 'three';
import { NO_SHADOW_OPACITY } from './noShadow';
import {
  buildResidentGeometry,
  residentMaterial,
  type OutfitLook,
  type ResidentDetail,
  type ResidentTemplate,
} from './residentModel';

// 가까운 몇 명만 깎은 모서리까지 그린다. 경계에서 깜빡이지 않게 벗어날 때는 조금 더 멀어야 한다
const NEAR_M = 9;
const NEAR_SLACK_M = 1;
const NEAR_MAX = 4;
// 화면 바로 밖에 선 주민의 그림자는 화면 안으로 들어온다
const SHADOW_REACH_M = 4;
const START_SLOTS = 4;
const DETAILS: readonly ResidentDetail[] = ['near', 'far', 'shadow'];
const ATTRIBUTES = [
  ['position', 3],
  ['normal', 3],
  ['color', 3],
  ['skinIndex', 4],
  ['skinWeight', 4],
] as const;

export interface CrowdBody {
  wear(look: OutfitLook): void;
  leave(): void;
}

export interface Crowd {
  readonly root: Group;
  /** 주민의 몸을 맡는다. root가 보이는 동안, 뼈가 선 자리에 그린다 */
  join(root: Object3D, bones: readonly Bone[], template: ResidentTemplate): CrowdBody;
  /** 매 프레임, 주민들의 자리를 정한 뒤: 누구를 얼마나 자세히 그릴지 정한다 */
  update(camera: Vector3, frustum: Frustum): void;
  dispose(): void;
}

interface Member {
  slot: number;
  root: Object3D;
  bones: readonly Bone[];
  inverses: readonly Matrix4[];
  shapes: Readonly<Record<ResidentDetail, BufferGeometry>> | null;
  distance: number;
  near: boolean;
  body: 'near' | 'far' | null;
  shadow: boolean;
}

/** 그리는 주민의 뼈만 한 프레임에 한 번 계산한다(three는 그림자와 화면을 그릴 때마다 전부 다시 센다) */
class CrowdSkeleton extends Skeleton {
  stale = true;
  drawn: Iterable<Member> = [];
  slotBones = 0;
  readonly #m = new Matrix4();

  override update(): void {
    if (!this.stale || !this.boneMatrices) return;
    this.stale = false;
    for (const { slot, bones, inverses, body, shadow } of this.drawn) {
      if (!body && !shadow) continue;
      for (let i = 0; i < bones.length; i++) {
        const bone = bones[i];
        const inverse = inverses[i];
        if (!bone || !inverse) continue;
        this.#m.multiplyMatrices(bone.matrixWorld, inverse);
        this.#m.toArray(this.boneMatrices, (slot * this.slotBones + i) * 16);
      }
    }
    if (this.boneTexture) this.boneTexture.needsUpdate = true;
  }
}

/**
 * 방 안의 다른 주민 전부의 몸. 뼈를 한 묶음으로 두고 스킨 메시 하나로 그려, 몇 명이든 드로우콜이 화면 하나·그림자 하나다.
 * 자리(slot)마다 꼭짓점 구간이 정해져 있고, 자세함이나 보이는 사람이 바뀌면 인덱스만 다시 쓴다
 */
export function createCrowd(): Crowd {
  const root = new Group();
  root.name = 'Crowd';
  const members = new Set<Member>();
  const sphere = new Sphere();
  // 그림자는 단순한 몸이 맡는다
  const material = residentMaterial().clone();
  // clone은 defines(주민 채움빛)를 옮기지 않는다
  material.defines = { ...residentMaterial().defines };
  material.opacity = NO_SHADOW_OPACITY;

  let slots = 0;
  let slotVertices = 0;
  let slotBones = 0;
  let mesh: SkinnedMesh | null = null;
  let shadow: SkinnedMesh | null = null;
  let skeleton: CrowdSkeleton | null = null;
  let dirty = false;

  const release = () => {
    for (const m of [mesh, shadow]) {
      m?.removeFromParent();
      m?.geometry.dispose();
    }
    skeleton?.dispose();
  };

  const build = () => {
    release();
    const attributes = ATTRIBUTES.map(([name, size]) => {
      const length = slots * slotVertices * size;
      const array = name === 'skinIndex' ? new Uint16Array(length) : new Float32Array(length);
      return [name, new BufferAttribute(array, size)] as const;
    });
    skeleton = new CrowdSkeleton(
      Array.from({ length: slots * slotBones }, () => new Bone()),
      Array.from({ length: slots * slotBones }, () => new Matrix4()),
    );
    skeleton.drawn = members;
    skeleton.slotBones = slotBones;
    const make = (name: string, of: typeof material) => {
      const g = new BufferGeometry();
      for (const [key, attribute] of attributes) g.setAttribute(key, attribute);
      const made = new SkinnedMesh(g, of);
      made.name = name;
      made.frustumCulled = false;
      if (skeleton) made.bind(skeleton, new Matrix4());
      root.add(made);
      return made;
    };
    mesh = make('CrowdBodies', material);
    shadow = make('CrowdShadows', residentMaterial());
    shadow.layers.disableAll();
  };

  const verticesOf = (m: Member) =>
    m.shapes
      ? DETAILS.reduce((n, d) => n + (m.shapes?.[d].getAttribute('position').count ?? 0), 0)
      : 0;

  /** 그 자리의 꼭짓점 구간에 세 모양을 잇달아 써 둔다 */
  const write = (m: Member) => {
    if (!mesh || !m.shapes) return;
    let vertex = m.slot * slotVertices;
    const from = vertex;
    for (const detail of DETAILS) {
      const shape = m.shapes[detail];
      const count = shape.getAttribute('position').count;
      for (const [name, size] of ATTRIBUTES) {
        const target = mesh.geometry.getAttribute(name) as BufferAttribute;
        target.array.set(shape.getAttribute(name).array, vertex * size);
        if (name === 'skinIndex')
          for (let i = vertex * size; i < (vertex + count) * size; i++)
            target.array[i] = (target.array[i] ?? 0) + m.slot * slotBones;
      }
      vertex += count;
    }
    for (const [name, size] of ATTRIBUTES) {
      const target = mesh.geometry.getAttribute(name) as BufferAttribute;
      target.addUpdateRange(from * size, (vertex - from) * size);
      target.needsUpdate = true;
    }
  };

  const index = (target: SkinnedMesh, pick: (m: Member) => ResidentDetail | null) => {
    let needed = 0;
    for (const m of members) {
      const detail = pick(m);
      if (detail && m.shapes) needed += m.shapes[detail].index?.count ?? 0;
    }
    let attribute = target.geometry.index;
    if (!attribute || attribute.count < needed) {
      attribute = new BufferAttribute(new Uint32Array(Math.ceil(needed * 1.5)), 1);
      attribute.setUsage(DynamicDrawUsage);
      target.geometry.setIndex(attribute);
    }
    let at = 0;
    for (const m of members) {
      const detail = pick(m);
      if (!detail || !m.shapes) continue;
      let vertex = m.slot * slotVertices;
      for (const d of DETAILS) {
        if (d === detail) break;
        vertex += m.shapes[d].getAttribute('position').count;
      }
      const source = m.shapes[detail].index;
      if (!source) continue;
      for (let i = 0; i < source.count; i++) attribute.array[at++] = source.getX(i) + vertex;
    }
    attribute.clearUpdateRanges();
    attribute.addUpdateRange(0, at);
    attribute.needsUpdate = true;
    target.geometry.setDrawRange(0, at);
    target.visible = at > 0;
  };

  const drop = (m: Member) => {
    if (m.shapes) for (const d of DETAILS) m.shapes[d].dispose();
    m.shapes = null;
  };

  return {
    root,
    join(memberRoot, bones, template) {
      const taken = new Set([...members].map((m) => m.slot));
      let slot = 0;
      while (taken.has(slot)) slot++;
      const member: Member = {
        slot,
        root: memberRoot,
        bones,
        // 뼈가 쉬는 자세일 때 불린다
        inverses: bones.map((b) => b.matrixWorld.clone().invert()),
        shapes: null,
        distance: 0,
        near: false,
        body: null,
        shadow: false,
      };
      members.add(member);
      return {
        wear(look) {
          drop(member);
          member.shapes = {
            near: buildResidentGeometry(template, look, 'near'),
            far: buildResidentGeometry(template, look, 'far'),
            shadow: buildResidentGeometry(template, look, 'shadow'),
          };
          const vertices = verticesOf(member);
          if (slot >= slots || vertices > slotVertices || bones.length > slotBones) {
            slots = Math.max(slot >= slots ? slots * 2 : slots, slot + 1, START_SLOTS);
            slotVertices = Math.max(slotVertices, vertices);
            slotBones = Math.max(slotBones, bones.length);
            build();
            for (const m of members) write(m);
          } else write(member);
          dirty = true;
        },
        leave() {
          if (!members.delete(member)) return;
          drop(member);
          dirty = true;
        },
      };
    },
    update(camera, frustum) {
      for (const m of members) {
        const { x, y, z } = m.root.position;
        sphere.center.set(x, y + 1, z);
        m.distance = camera.distanceTo(sphere.center);
      }
      for (const m of members) {
        let closer = 0;
        for (const o of members) if (o.distance < m.distance) closer++;
        m.near = m.distance < NEAR_M + (m.near ? NEAR_SLACK_M : 0) && closer < NEAR_MAX;
        const { x, y, z } = m.root.position;
        sphere.center.set(x, y + 1, z);
        const shown = m.root.visible && m.shapes !== null;
        sphere.radius = 1.3;
        const body = !shown || !frustum.intersectsSphere(sphere) ? null : m.near ? 'near' : 'far';
        sphere.radius = SHADOW_REACH_M;
        const cast = shown && frustum.intersectsSphere(sphere);
        if (body !== m.body || cast !== m.shadow) dirty = true;
        m.body = body;
        m.shadow = cast;
      }
      if (skeleton) skeleton.stale = true;
      if (!dirty || !mesh || !shadow) return;
      dirty = false;
      index(mesh, (m) => m.body);
      index(shadow, (m) => (m.shadow ? 'shadow' : null));
    },
    dispose() {
      for (const m of members) drop(m);
      members.clear();
      release();
      material.dispose();
    },
  };
}
