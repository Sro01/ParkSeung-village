import type { Mesh } from 'three';
import {
  AnimationMixer,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Frustum,
  Group,
  InstancedMesh,
  LoopOnce,
  LoopRepeat,
  Matrix4,
  MeshBasicMaterial,
  Object3D,
  Shape,
  ShapeGeometry,
  Skeleton,
  SkinnedMesh,
  Sphere,
  Vector3,
  type AnimationAction,
  type AnimationClip,
  type Bone,
  type Material,
} from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { CLONE_TUNING, type CloneAction } from '@psv/shared';
import { loadGltf, type GLTF } from '../assets';
import { disposeObject } from '../dispose';
import { createBlobShadows } from '../engine';
import { residentUrl } from '../sandbox/avatars';
import { CAT_URL, CAT_VIEW_SCALE, gait, paintCat, type CatClip } from '../sandbox/catView';
import { residentMaterial } from '../sandbox/residentModel';
import { createDissolve, type Dissolve } from './dissolve';
import { createReveal, type Reveal } from './reveal';
import type { CreateCloneCats } from './types';

const { move, punch, tickMs, vanish } = CLONE_TUNING;

interface Motion {
  clip: CatClip;
  /** 반복 클립의 재생 속도 */
  speed?: number;
  /** 한 번 하는 동작이 끝나는 시간. 재생 속도를 여기에 맞춘다 */
  fitMs?: number;
  /** 앉거나 엎드리는 동작은 천천히 넘어간다 */
  low?: boolean;
}

/** 동작 → 클립. null = 하던 자세 그대로 꺼진다(움직이던 중이면 선다) */
export const CLONE_MOTIONS: Readonly<Record<CloneAction, Motion | null>> = {
  idle: { clip: 'idle' },
  walk: { clip: 'walk', speed: gait('walk', move.walkSpeed).timeScale },
  // 북어를 먹어 느려진 걸음은 발놀림으로 티 내지 않는다
  run: { clip: 'run', speed: gait('run', move.runSpeeds[0]).timeScale },
  groom: { clip: 'groom', low: true },
  loaf: { clip: 'loaf', low: true },
  eat: { clip: 'eat' },
  punch: { clip: 'punch', fitMs: punch.swingMs },
  stun: { clip: 'sit', low: true },
  hiss: { clip: 'hiss', fitMs: vanish.cloneMs },
  fade: null,
  reveal: null,
};
const VANISHING: ReadonlySet<CloneAction> = new Set(['hiss', 'fade', 'reveal']);
/** 상태에서 빠지기 한 틱 전에 다 꺼진다 */
const VANISH_MS = vanish.cloneMs - tickMs;
const FADE_MS = 160;
const LOW_FADE_MS = 320;
// 화면 바로 밖에 선 씅질이의 그림자와 드러난 주민은 화면 안으로 들어온다
const VIEW_REACH_M = 4;
const BLOB_SIZE = 0.6 * CAT_VIEW_SCALE;
// 드러난 주민(1번)보다 뒤에 그려야 그 위에 비친다
const HOLOGRAM_ORDER = 2;
const STAR = { count: 3, size: 0.11, ring: 0.28, lift: 0.44, turnMs: 1_400, color: '#ffd84a' };

/** 묶음의 뼈. three는 그림자와 화면을 그릴 때마다 다시 세므로 write를 부를 때 한 번만 계산한다 */
class CatSkeleton extends Skeleton {
  override update(): void {}
  write(): void {
    super.update();
  }
}

/** 한 마리의 지오메트리를 자리 수만큼 잇는다. 자리마다 뼈 번호만 다르다 */
function repeated(source: BufferGeometry, slots: number, bones: number): BufferGeometry {
  const made = new BufferGeometry();
  for (const [name, from] of Object.entries(source.attributes)) {
    const { count, itemSize } = from;
    const one = new Float32Array(count * itemSize);
    for (let i = 0; i < count; i++)
      for (let k = 0; k < itemSize; k++) one[i * itemSize + k] = from.getComponent(i, k);
    const all =
      name === 'skinIndex'
        ? new Uint16Array(one.length * slots)
        : new Float32Array(one.length * slots);
    for (let slot = 0; slot < slots; slot++) all.set(one, one.length * slot);
    if (name === 'skinIndex')
      for (let i = 0; i < all.length; i++)
        all[i] = (all[i] ?? 0) + Math.floor(i / one.length) * bones;
    made.setAttribute(name, new BufferAttribute(all, itemSize));
  }
  made.setIndex(new BufferAttribute(new Uint32Array((source.index?.count ?? 0) * slots), 1));
  return made;
}

/** 그 자리들만 그리게 인덱스를 다시 쓴다 */
function drawSlots(mesh: Mesh, source: BufferGeometry, slots: readonly number[]): void {
  const to = mesh.geometry.index;
  const from = source.index;
  if (!to || !from) return;
  const vertices = source.getAttribute('position').count;
  let at = 0;
  for (const slot of slots)
    for (let i = 0; i < from.count; i++) to.array[at++] = from.getX(i) + slot * vertices;
  to.needsUpdate = true;
  mesh.geometry.setDrawRange(0, at);
  mesh.visible = at > 0;
}

interface Playing {
  action: AnimationAction;
  weight: number;
}

/** 자리 하나의 뼈와 동작. 씅질이가 빠지면 다음 씅질이가 쓴다 */
interface Rig {
  body: Object3D;
  bones: Bone[];
  inverses: Matrix4[];
  /** 처음 자세로 돌려놓고 phase(0~1)만큼 지난 idle부터 시작한다 */
  reset(phase: number): void;
  play(action: CloneAction): void;
  update(dtMs: number): void;
  dispose(): void;
}

function createRig(gltf: GLTF, clips: ReadonlyMap<string, AnimationClip>): Rig {
  const body = cloneSkinned(gltf.scene);
  body.scale.setScalar(CAT_VIEW_SCALE);
  const skins: SkinnedMesh[] = [];
  body.traverse((o) => {
    if (o instanceof SkinnedMesh) skins.push(o);
  });
  const skeleton = skins[0]?.skeleton;
  if (!skeleton) throw new Error('씅질이 모델에 뼈가 없다');
  // 몸은 묶음이 그리므로 뼈만 남긴다
  for (const s of skins) s.removeFromParent();

  const mixer = new AnimationMixer(body);
  const playing: Playing[] = [];
  let current: Playing | null = null;
  let low = false;
  let fadeLeft = 0;

  const start = (motion: Motion): Playing | null => {
    const clip = clips.get(motion.clip);
    if (!clip) return null;
    const action = mixer.clipAction(clip);
    let p = playing.find((x) => x.action === action);
    // 아직 섞여 있는 반복 동작으로 되돌아오면 끊지 않고 이어 간다
    if (!p || motion.fitMs) action.reset().play();
    if (!p) playing.push((p = { action, weight: 0 }));
    action.setLoop(motion.fitMs ? LoopOnce : LoopRepeat, Infinity);
    action.clampWhenFinished = true;
    action.timeScale = motion.fitMs ? (clip.duration * 1000) / motion.fitMs : (motion.speed ?? 1);
    fadeLeft = low || motion.low ? LOW_FADE_MS : FADE_MS;
    low = motion.low ?? false;
    current = p;
    return p;
  };

  return {
    body,
    bones: skeleton.bones,
    inverses: skeleton.boneInverses,
    reset(phase) {
      mixer.stopAllAction();
      playing.length = 0;
      low = false;
      const p = start({ clip: 'idle' });
      if (!p) return;
      p.weight = 1;
      fadeLeft = 0;
      p.action.time = phase * p.action.getClip().duration;
    },
    play(action) {
      const motion = CLONE_MOTIONS[action];
      if (motion) start(motion);
      else if (!low) start({ clip: 'idle' });
    },
    update(dtMs) {
      // 남의 비중을 같은 비율로 줄이고 나머지를 지금 동작이 갖는다. 합이 늘 1이라 도중에 또 바뀌어도 튀지 않는다
      const keep = fadeLeft > dtMs ? 1 - dtMs / fadeLeft : 0;
      fadeLeft = Math.max(0, fadeLeft - dtMs);
      let others = 0;
      for (let i = playing.length - 1; i >= 0; i--) {
        const p = playing[i];
        if (!p || p === current) continue;
        p.weight *= keep;
        others += p.weight;
        p.action.setEffectiveWeight(p.weight);
        if (p.weight > 0) continue;
        p.action.stop();
        playing.splice(i, 1);
      }
      if (current) {
        current.weight = 1 - others;
        current.action.setEffectiveWeight(current.weight);
      }
      mixer.update(dtMs / 1000);
    },
    dispose() {
      mixer.stopAllAction();
      mixer.uncacheRoot(body);
    },
  };
}

/** id → 0~1. 모두가 한꺼번에 숨 쉬지 않게 처음 서 있는 동작을 어긋나게 한다. id는 무작위라 정체와 상관없다 */
function phaseOf(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (Math.imul(h, 31) + id.charCodeAt(i)) | 0;
  return ((h >>> 0) % 997) / 997;
}

function starGeometry(): BufferGeometry {
  const shape = new Shape();
  for (let i = 0; i < 10; i++) {
    const r = STAR.size * (i % 2 ? 0.5 : 1);
    const a = Math.PI / 2 + (i * Math.PI) / 5;
    shape[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r);
  }
  return new ShapeGeometry(shape);
}

interface Cat {
  slot: number;
  rig: Rig;
  action: CloneAction;
  /** 지금 동작을 시작한 뒤 지난 시간 */
  ms: number;
  /** 몸이나 그림자가 화면에 들어온다. 아니어도 동작은 계속 흘러 돌아올 때 튀지 않는다 */
  inView: boolean;
  hologram: Dissolve | null;
  resident: Reveal | 'loading' | null;
}

/**
 * 씅질이 전부. 뼈를 한 묶음으로 두고 털과 눈을 메시 하나씩으로 그려, 몇 마리든 드로우콜이 같다.
 * 꺼지는 씅질이만 묶음에서 빠져 제 재질로 그려진다. 누가 사람인지·내 것인지는 여기서 모른다.
 * root는 원점에 그대로 둔다. 첫 꺼짐에서 끊기지 않게 엔진의 prepare 전에 씬에 넣는다
 */
export const createCloneCats: CreateCloneCats = async (capacity) => {
  // 주민은 드러날 때 바로 쓰려고 미리 받아 둔다
  const [gltf] = await Promise.all([
    loadGltf(CAT_URL),
    loadGltf(residentUrl('male')),
    loadGltf(residentUrl('female')),
  ]);
  const clips = new Map(gltf.animations.map((c) => [c.name, c]));
  const root = new Group();
  root.name = 'CloneCats';

  const rigs = Array.from({ length: capacity }, () => createRig(gltf, clips));
  const bonesPerCat = rigs[0]?.bones.length ?? 0;
  const skeleton = new CatSkeleton(
    rigs.flatMap((r) => r.bones),
    rigs.flatMap((r) => r.inverses),
  );

  const parts: { geometry: BufferGeometry; material: Material; herd: SkinnedMesh }[] = [];
  const painted = cloneSkinned(gltf.scene);
  paintCat(painted);
  painted.traverse((o) => {
    if (!(o instanceof SkinnedMesh)) return;
    const { geometry, material } = o as SkinnedMesh<BufferGeometry, Material>;
    const herd = new SkinnedMesh(repeated(geometry, capacity, bonesPerCat), material);
    herd.name = `Herd${material.name}`;
    herd.frustumCulled = false;
    herd.visible = false;
    herd.bind(skeleton, new Matrix4());
    root.add(herd);
    parts.push({ geometry, material, herd });
  });

  const blobs = createBlobShadows(capacity);
  const stars = new InstancedMesh(
    starGeometry(),
    new MeshBasicMaterial({ color: STAR.color, side: DoubleSide }),
    capacity * STAR.count,
  );
  stars.name = 'StunStars';
  for (const m of [blobs, stars]) {
    m.frustumCulled = false;
    m.count = 0;
    root.add(m);
  }

  // 꺼지는 재질의 셰이더를 prepare가 미리 컴파일하게, 그리지 않는 것을 하나씩 걸어 둔다
  const blank = new BufferGeometry();
  // three는 지오메트리에 있는 칸에 따라 다른 셰이더를 만든다
  for (const name of ['position', 'normal', 'color'])
    blank.setAttribute(name, new BufferAttribute(new Float32Array(9), 3));
  const spares = [
    createDissolve(parts, skeleton, HOLOGRAM_ORDER),
    createDissolve([{ geometry: blank, material: residentMaterial() }], skeleton, HOLOGRAM_ORDER),
  ];
  for (const s of spares) {
    s.root.visible = false;
    root.add(s.root);
  }

  const cats = new Map<string, Cat>();
  const known = new Set<string>();
  /** 씅질이보다 먼저 온 것까지. 씅질이가 빠지면 지운다 */
  const residents = new Map<string, Parameters<typeof createReveal>[0]>();
  const free = rigs.map((_, i) => i).reverse();
  const head = new Vector3();
  const spot = new Object3D();
  const viewProjection = new Matrix4();
  const frustum = new Frustum();
  const reach = new Sphere(new Vector3(), VIEW_REACH_M);
  let clock = 0;
  let herdChanged = false;
  let disposed = false;

  const remove = (id: string, cat: Cat) => {
    cat.hologram?.dispose();
    if (cat.resident !== 'loading') cat.resident?.dispose();
    cats.delete(id);
    residents.delete(id);
    free.push(cat.slot);
    herdChanged = true;
  };

  const add = (id: string): Cat | null => {
    const slot = free.pop();
    const rig = rigs[slot ?? -1];
    if (slot === undefined || !rig) return null;
    rig.reset(phaseOf(id));
    const cat: Cat = {
      slot,
      rig,
      action: 'idle',
      ms: 0,
      inView: false,
      hologram: null,
      resident: null,
    };
    cats.set(id, cat);
    herdChanged = true;
    return cat;
  };

  const showResident = (id: string, cat: Cat) => {
    const who = residents.get(id);
    if (!who || cat.resident || cat.action !== 'reveal') return;
    cat.resident = 'loading';
    createReveal(who).then(
      (made) => {
        if (disposed || cats.get(id) !== cat) {
          made.dispose();
          return;
        }
        cat.resident = made;
        root.add(made.root);
      },
      (e: unknown) => console.warn('드러난 주민을 그리지 못했다', e),
    );
  };

  const drawStars = (cat: Cat, count: number) => {
    cat.rig.body.getObjectByName('Head')?.getWorldPosition(head);
    for (let i = 0; i < STAR.count; i++) {
      const a = (clock / STAR.turnMs + i / STAR.count) * Math.PI * 2;
      spot.position.set(
        head.x + Math.sin(a) * STAR.ring,
        head.y + STAR.lift + Math.sin(a * 2) * 0.03,
        head.z + Math.cos(a) * STAR.ring,
      );
      spot.rotation.set(0, a, 0);
      spot.scale.setScalar(Math.min(1, cat.ms / 200));
      spot.updateMatrix();
      stars.setMatrixAt(count + i, spot.matrix);
    }
  };

  return {
    root,
    update(list, dtMs, camera) {
      clock += dtMs;
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(
        viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      );
      known.clear();
      for (const { id } of list) known.add(id);
      for (const [id, cat] of cats) if (!known.has(id)) remove(id, cat);

      let shadows = 0;
      let starCount = 0;
      for (const { id, x, z, ry, action } of list) {
        const cat = cats.get(id) ?? add(id);
        if (!cat) continue;
        const { rig } = cat;
        cat.ms += dtMs;
        if (action !== cat.action) {
          cat.action = action;
          cat.ms = 0;
          rig.play(action);
          if (VANISHING.has(action) && !cat.hologram) {
            cat.hologram = createDissolve(
              parts,
              new Skeleton(rig.bones, rig.inverses),
              HOLOGRAM_ORDER,
            );
            root.add(cat.hologram.root);
            herdChanged = true;
          }
        }
        rig.body.position.set(x, 0, z);
        rig.body.rotation.y = ry;
        rig.update(dtMs);
        rig.body.updateMatrixWorld();

        const gone = cat.hologram ? Math.min(1, cat.ms / VANISH_MS) : 0;
        reach.center.set(x, 0.5, z);
        const inView = frustum.intersectsSphere(reach);
        if (inView !== cat.inView) {
          cat.inView = inView;
          herdChanged = true;
        }
        if (cat.hologram) {
          cat.hologram.update(gone, dtMs);
          cat.hologram.root.visible &&= inView;
        }
        showResident(id, cat);
        if (cat.resident && cat.resident !== 'loading') {
          cat.resident.root.position.set(x, 0, z);
          cat.resident.root.rotation.y = ry;
          cat.resident.update(cat.ms, dtMs);
          cat.resident.root.visible &&= inView;
        }

        if (gone < 1) {
          spot.position.set(x, 0.01, z);
          spot.rotation.set(0, 0, 0);
          spot.scale.setScalar(BLOB_SIZE * (1 - gone));
          spot.updateMatrix();
          blobs.setMatrixAt(shadows++, spot.matrix);
        }
        if (action === 'stun') {
          drawStars(cat, starCount);
          starCount += STAR.count;
        }
      }
      skeleton.write();
      blobs.count = shadows;
      blobs.instanceMatrix.needsUpdate = true;
      stars.count = starCount;
      stars.instanceMatrix.needsUpdate = true;

      if (!herdChanged) return;
      herdChanged = false;
      const slots = [...cats.values()].filter((c) => c.inView && !c.hologram).map((c) => c.slot);
      for (const { herd, geometry } of parts) drawSlots(herd, geometry, slots);
    },
    reveal(resident) {
      residents.set(resident.cat, resident);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const [id, cat] of cats) remove(id, cat);
      residents.clear();
      for (const r of rigs) r.dispose();
      // 씅질이와 주민의 glb 원본은 공유 표시라 남고, 여기서 만든 것만 해제된다
      disposeObject(root);
    },
  };
};
