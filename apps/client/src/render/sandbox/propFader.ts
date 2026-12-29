import {
  Box3,
  MathUtils,
  Matrix4,
  Mesh,
  type BufferGeometry,
  type InstancedMesh,
  type Material,
  type Object3D,
  Vector3,
} from 'three';
import {
  CAT_COLUMNS,
  CAT_ROWS,
  createBlocker,
  createBodySight,
  HEADROOM_ROWS,
  type Blocker,
} from './occlusion';

export const FADED_OPACITY = 0.3;
/** 동시에 반투명할 수 있는 소품 수. 넘치면 되돌아가던 것을 바로 되돌려 자리를 내고, 그래도 없으면 불투명한 채로 둔다 */
export const MAX_GHOSTS = 8;
const FADE_MS = 150;
const JUDGE_MS = 100;
// 카메라에서 이 거리(m) 안이면 vanishNear 소품이 다 사라지고, 멀어지며 FADED_OPACITY까지 돌아온다
const VANISH_M = 3;
const VANISH_END_M = 5;
// 카메라가 잎 속으로 들어간 뒤에 옅어지면 잎 없는 줄기 토막이 잠깐 앞을 막는다. 이만큼 다가오면 미리 치운다
const NEAR_EYE_M = 1;
// 나무 사이를 걸을 때 깜빡이지 않게, 이만큼 이어서 가리지 않아야 되돌린다
const CLEAR_JUDGES = 2;
// 몸의 점 12개 가운데 이만큼(머리 전체, 또는 몸을 세로로 가르는 줄기) 가려져야 옅어진다
const HIDDEN_POINTS = 3;
// 경계에서 깜빡이지 않게, 옅어진 것은 이보다 덜 가려야 되돌린다
const KEEP_POINTS = 2;
// 유령은 다른 반투명(그림자·입구 표시)을 다 그린 뒤에 덧그린다. 글자 면이 먼저 깊이를 써서 뒤의 몸통과 두 겹이 되지 않는다
const FACE_ORDER = 10;
const BODY_ORDER = 11;

/** 소품을 이루는 메시 하나 */
export interface FadePart {
  readonly geometry: BufferGeometry;
  readonly material: Material;
  /** 부모(FadeTarget.parent) 기준 변환 */
  readonly matrix: Matrix4;
  /** 글자·사진 면처럼 한 겹이라 안쪽 면이 비칠 일이 없다 */
  readonly flat: boolean;
  /** 원본을 숨기거나 정확히 되돌린다 */
  setHidden(hidden: boolean): void;
  /** 지금 있는지(주인이 없는 집의 문패는 없다). 없으면 늘 있다 */
  present?(): boolean;
}

/** 통째로 반투명해지는 단위(소품 하나) */
export interface FadeTarget {
  /** 유령을 붙일 곳. 숨겨져 있으면 가리는 것으로 보지 않는다 */
  readonly parent: Object3D;
  /** 이것이 캐릭터를 가리면 옅어진다 */
  readonly blockers: readonly Blocker[];
  readonly parts: readonly FadePart[];
  /** 캐릭터의 머리 위를 가려도 옅어진다(밑으로 지나다니는 문) */
  readonly overhead?: boolean;
  /** 옅어진 채 카메라가 바짝 붙으면 아예 안 보인다 */
  readonly vanishNear?: boolean;
}

export interface PropFader {
  /** 지금 반투명한(되돌아가는 중 포함) 소품 수 */
  readonly ghostCount: number;
  /** 지금 불투명하게 서 있는 소품의 가리는 면을 out에 더한다 */
  addSolids(out: Blocker[]): void;
  /** 매 프레임. eye = 카메라 위치(null이면 모두 되돌린다), feet = 가려지면 안 되는 캐릭터의 발밑 */
  update(
    dtMs: number,
    eye: { x: number; y: number; z: number } | null,
    feet: { x: number; y: number; z: number },
  ): void;
  /** 원본을 되돌리고 유령 재질을 해제한다. 지오메트리·텍스처는 원본과 같이 쓰므로 건드리지 않는다 */
  dispose(): void;
}

const HIDDEN = new Matrix4().makeScale(0, 0, 0);

export function instancePart(mesh: InstancedMesh, index: number, matrix: Matrix4): FadePart {
  return {
    geometry: mesh.geometry,
    material: mesh.material as Material,
    matrix,
    flat: false,
    setHidden(hidden) {
      mesh.setMatrixAt(index, hidden ? HIDDEN : matrix);
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}

export function meshPart(mesh: Mesh, flat: boolean): FadePart {
  return {
    geometry: mesh.geometry,
    material: mesh.material as Material,
    matrix: mesh.matrix,
    flat,
    setHidden(hidden) {
      mesh.visible = !hidden;
    },
  };
}

/** 소품의 몸통들(글자 면은 몸통 앞에 붙어 있어 뺀다). parent의 월드 변환은 고정이라고 본다 */
export function blockersOf(parent: Object3D, parts: readonly FadePart[]): Blocker[] {
  parent.updateWorldMatrix(true, false);
  return parts
    .filter((p) => !p.flat)
    .map((p) => createBlocker(p.geometry, parent.matrixWorld.clone().multiply(p.matrix)));
}

function worldBox(blockers: readonly Blocker[]): Box3 {
  const all = new Box3();
  for (const { box, toLocal } of blockers)
    all.union(box.clone().applyMatrix4(toLocal.clone().invert()));
  return all;
}

interface Slot {
  target: FadeTarget | null;
  wanted: boolean;
  /** 이어서 가리지 않은 판정 수 */
  clears: number;
  opacity: number;
  ghosts: { mesh: Mesh; part: FadePart }[];
  /** 지금 target이 쓰는 유령 재질 */
  active: Material[];
  /** 원본 재질 → 이 자리의 유령 재질(다음 소품이 다시 쓴다) */
  materials: Map<Material, Material>;
}

/**
 * 카메라와 캐릭터 사이의 소품을 원본 대신 반투명한 유령으로 바꿔 그린다.
 * forCat = 따라가는 것이 씅질이다. 몸을 그 크기로 재고, 카메라에 바짝 다가온 vanishNear 소품도 치운다
 */
export function createPropFader(targets: readonly FadeTarget[], forCat = false): PropFader {
  const sight = forCat ? createBodySight(CAT_ROWS, CAT_COLUMNS) : createBodySight();
  const headroom = createBodySight(HEADROOM_ROWS);
  const slots: Slot[] = [];
  const depthOnly = new Map<Material, Material>();
  const vanishBoxes = new Map(
    targets.filter((t) => t.vanishNear).map((t) => [t, worldBox(t.blockers)]),
  );
  const eyeAt = new Vector3();
  let sinceJudge = JUDGE_MS;

  const fadedOpacity = (target: FadeTarget) => {
    const box = vanishBoxes.get(target);
    if (!box) return FADED_OPACITY;
    return FADED_OPACITY * MathUtils.smoothstep(box.distanceToPoint(eyeAt), VANISH_M, VANISH_END_M);
  };

  const nearEye = (t: FadeTarget) =>
    forCat && (vanishBoxes.get(t)?.distanceToPoint(eyeAt) ?? Infinity) < NEAR_EYE_M;

  const hides = (t: FadeTarget, points: number) =>
    t.parent.visible &&
    (nearEye(t) ||
      sight.hiddenBy(t.blockers, points) >= points ||
      (t.overhead === true && headroom.hiddenBy(t.blockers, points) >= points));

  const addGhost = (slot: Slot, target: FadeTarget, part: FadePart, material: Material) => {
    const ghost = new Mesh(part.geometry, material);
    ghost.name = 'PropGhost';
    ghost.matrix.copy(part.matrix);
    ghost.matrixAutoUpdate = false;
    ghost.matrixWorldNeedsUpdate = true;
    ghost.renderOrder = part.flat ? FACE_ORDER : BODY_ORDER;
    target.parent.add(ghost);
    slot.ghosts.push({ mesh: ghost, part });
  };

  const depthMaterial = (source: Material) => {
    let m = depthOnly.get(source);
    if (!m) {
      m = source.clone();
      m.transparent = true;
      m.colorWrite = false;
      depthOnly.set(source, m);
    }
    return m;
  };

  const ghostMaterial = (slot: Slot, part: FadePart) => {
    let m = slot.materials.get(part.material);
    if (!m) {
      m = part.material.clone();
      m.transparent = true;
      m.depthWrite = part.flat;
      slot.materials.set(part.material, m);
    }
    if (!slot.active.includes(m)) slot.active.push(m);
    return m;
  };

  const begin = (slot: Slot, target: FadeTarget) => {
    slot.target = target;
    slot.wanted = true;
    slot.clears = 0;
    slot.opacity = 1;
    for (const part of target.parts) {
      if (part.present?.() === false) continue;
      // 깊이만 먼저 그려 벽 너머 안쪽 면이 겹쳐 비치지 않게 한다. 둘은 거리가 같아 먼저 만든 쪽이 먼저 그려진다
      if (!part.flat) addGhost(slot, target, part, depthMaterial(part.material));
      addGhost(slot, target, part, ghostMaterial(slot, part));
      part.setHidden(true);
    }
  };

  const release = (slot: Slot) => {
    if (!slot.target) return;
    for (const part of slot.target.parts) part.setHidden(false);
    for (const { mesh } of slot.ghosts) mesh.removeFromParent();
    slot.ghosts.length = 0;
    slot.active.length = 0;
    slot.target = null;
  };

  const isFading = (target: FadeTarget) => {
    for (const s of slots) if (s.target === target) return true;
    return false;
  };

  const takeSlot = (): Slot | null => {
    for (const s of slots) if (!s.target) return s;
    if (slots.length < MAX_GHOSTS) {
      const slot: Slot = {
        target: null,
        wanted: false,
        clears: 0,
        opacity: 1,
        ghosts: [],
        active: [],
        materials: new Map(),
      };
      slots.push(slot);
      return slot;
    }
    for (const s of slots) {
      if (s.wanted) continue;
      release(s);
      return s;
    }
    return null;
  };

  const judge = () => {
    for (const s of slots) {
      if (!s.target) continue;
      s.clears = hides(s.target, KEEP_POINTS) ? 0 : s.clears + 1;
      s.wanted = s.clears < CLEAR_JUDGES;
    }
    for (const t of targets) {
      if (isFading(t) || !hides(t, HIDDEN_POINTS)) continue;
      const slot = takeSlot();
      if (!slot) return;
      begin(slot, t);
    }
  };

  return {
    get ghostCount() {
      return slots.filter((s) => s.target).length;
    },
    addSolids(out) {
      for (const t of targets) if (t.parent.visible && !isFading(t)) out.push(...t.blockers);
    },
    update(dtMs, eye, feet) {
      sinceJudge += dtMs;
      if (eye) eyeAt.set(eye.x, eye.y, eye.z);
      if (!eye) {
        for (const s of slots) s.wanted = false;
        sinceJudge = JUDGE_MS;
      } else if (sinceJudge >= JUDGE_MS) {
        sinceJudge = 0;
        sight.aim(eye, feet);
        headroom.aim(eye, feet);
        judge();
      }
      const step = ((1 - FADED_OPACITY) * dtMs) / FADE_MS;
      for (const s of slots) {
        if (!s.target) continue;
        const goal = s.wanted ? fadedOpacity(s.target) : 1;
        s.opacity += MathUtils.clamp(goal - s.opacity, -step, step);
        if (!s.wanted && s.opacity >= 1) release(s);
        else {
          for (const m of s.active) m.opacity = s.opacity;
          for (const { mesh, part } of s.ghosts)
            mesh.visible = s.opacity > 0 && (part.present?.() ?? true);
        }
      }
    },
    dispose() {
      for (const s of slots) {
        release(s);
        for (const m of s.materials.values()) m.dispose();
        s.materials.clear();
      }
      for (const m of depthOnly.values()) m.dispose();
      depthOnly.clear();
    },
  };
}
