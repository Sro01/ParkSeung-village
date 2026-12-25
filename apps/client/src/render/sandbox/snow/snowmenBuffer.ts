import { SNOWMEN_MAX, type Vec2 } from '@psv/shared';
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Mesh,
  MeshLambertMaterial,
  Vector4,
  type Matrix4,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { markStatic } from '../../pipeline';
import { FINE_SNOWMEN } from './snowmanModel';

// 눈사람 하나의 꼭짓점 자리(가까운 모양 + 먼 모양). 가장 무겁게 꾸민 것보다 조금 넉넉하다
const FINE_VERTICES = 1100 * 3;
const FAR_VERTICES = 430 * 3;
const SLOT = FINE_VERTICES + FAR_VERTICES;
// 두 눈사람 사이에서 모양이 깜빡이지 않게, 이만큼(m) 더 가까워져야 바꾼다
const SWITCH_M = 0.5;

/** 막 쌓인 눈사람만 셰이더로 눌렀다 편다. 꼭짓점을 다시 올리면 그림자도 매번 다시 굽는다 */
class SnowmenMaterial extends MeshLambertMaterial {
  /** x, z, 바닥 높이, 눌린 정도 */
  readonly pop = { value: new Vector4() };
  override onBeforeCompile(shader: WebGLProgramParametersWithUniforms): void {
    shader.uniforms.pop = this.pop;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec4 pop;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        if ( pop.w != 0.0 && distance( transformed.xz, pop.xy ) < 1.1 ) {
          transformed.xz = pop.xy + ( transformed.xz - pop.xy ) * ( 1.0 + pop.w );
          transformed.y = pop.z + ( transformed.y - pop.z ) * ( 1.0 - pop.w );
        }`,
      );
  }
}

interface Slot {
  used: boolean;
  x: number;
  z: number;
  fineCount: number;
  farCount: number;
  box: Box3;
}

export interface SnowmenBuffer {
  readonly mesh: Mesh;
  /** 두 모양을 놓고 자리 번호를 돌려준다. 자리가 없으면 -1. 넘긴 지오메트리는 해제한다 */
  write(slot: number, fine: BufferGeometry, far: BufferGeometry, place: Matrix4, at: Vec2): number;
  remove(slot: number): void;
  /** squash = 0이면 제 모양 */
  pop(x: number, z: number, groundY: number, squash: number): void;
  /** me에게 가까운 것만 자세한 모양으로 그린다 */
  focus(me: Vec2): void;
  dispose(): void;
}

/** 방의 눈사람 전부를 드로우콜 하나로 그린다. 바뀐 눈사람의 자리만 다시 올린다 */
export function createSnowmenBuffer(): SnowmenBuffer {
  const total = SLOT * SNOWMEN_MAX;
  const position = new BufferAttribute(new Float32Array(total * 3), 3);
  const normal = new BufferAttribute(new Int8Array(total * 4), 4, true);
  const color = new BufferAttribute(new Float32Array(total * 3), 3);
  const index = new BufferAttribute(
    new Uint32Array(FINE_SNOWMEN * FINE_VERTICES + (SNOWMEN_MAX - FINE_SNOWMEN) * FAR_VERTICES),
    1,
  );
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', position);
  geometry.setAttribute('normal', normal);
  geometry.setAttribute('color', color);
  geometry.setIndex(index);
  const bounds = new Box3();
  geometry.boundingBox = bounds;
  const material = new SnowmenMaterial({ vertexColors: true });
  const mesh = new Mesh(geometry, material);
  mesh.name = 'Snowmen';
  mesh.frustumCulled = false;
  mesh.visible = false;
  markStatic(mesh);

  const slots: Slot[] = Array.from({ length: SNOWMEN_MAX }, () => ({
    used: false,
    x: 0,
    z: 0,
    fineCount: 0,
    farCount: 0,
    box: new Box3(),
  }));
  const fineSlots: number[] = new Array<number>(FINE_SNOWMEN).fill(-1);
  const picked: number[] = new Array<number>(FINE_SNOWMEN).fill(-1);

  const reindex = () => {
    let n = 0;
    bounds.makeEmpty();
    slots.forEach((s, i) => {
      if (!s.used) return;
      bounds.union(s.box);
      const fine = fineSlots.includes(i);
      const from = i * SLOT + (fine ? 0 : FINE_VERTICES);
      const count = fine ? s.fineCount : s.farCount;
      for (let v = 0; v < count; v++) index.array[n++] = from + v;
    });
    index.clearUpdateRanges();
    index.addUpdateRange(0, n);
    index.needsUpdate = true;
    geometry.setDrawRange(0, n);
    mesh.visible = n > 0;
  };

  const copy = (from: BufferGeometry, at: number, room: number): number => {
    const p = from.getAttribute('position');
    const nor = from.getAttribute('normal');
    const col = from.getAttribute('color');
    const count = Math.min(p.count, room);
    for (let i = 0; i < count; i++) {
      position.setXYZ(at + i, p.getX(i), p.getY(i), p.getZ(i));
      normal.setXYZW(at + i, nor.getX(i), nor.getY(i), nor.getZ(i), 0);
      color.setXYZ(at + i, col.getX(i), col.getY(i), col.getZ(i));
    }
    for (const a of [position, normal, color]) {
      a.addUpdateRange(at * a.itemSize, count * a.itemSize);
      a.needsUpdate = true;
    }
    return count;
  };

  return {
    mesh,
    write(slot, fine, far, place, at) {
      const i = slot >= 0 ? slot : slots.findIndex((s) => !s.used);
      const s = slots[i];
      if (s) {
        fine.applyMatrix4(place);
        far.applyMatrix4(place);
        s.used = true;
        s.x = at.x;
        s.z = at.z;
        s.fineCount = copy(fine, i * SLOT, FINE_VERTICES);
        s.farCount = copy(far, i * SLOT + FINE_VERTICES, FAR_VERTICES);
        if (fine.boundingBox) s.box.copy(fine.boundingBox);
        reindex();
      }
      fine.dispose();
      far.dispose();
      return s ? i : -1;
    },
    remove(slot) {
      const s = slots[slot];
      if (!s) return;
      s.used = false;
      for (let k = 0; k < fineSlots.length; k++) if (fineSlots[k] === slot) fineSlots[k] = -1;
      // 꼭짓점이 바뀐 것으로 알려야 사라진 눈사람의 그림자도 지워진다
      position.addUpdateRange(slot * SLOT * 3, 3);
      position.needsUpdate = true;
      reindex();
    },
    pop(x, z, groundY, squash) {
      material.pop.value.set(x, z, groundY, squash);
    },
    focus(me) {
      let changed = false;
      for (let k = 0; k < picked.length; k++) {
        let best = -1;
        let bestD = Infinity;
        for (let i = 0; i < slots.length; i++) {
          const s = slots[i];
          if (!s?.used) continue;
          let taken = false;
          for (let j = 0; j < k; j++) taken ||= picked[j] === i;
          if (taken) continue;
          const d =
            Math.sqrt((s.x - me.x) ** 2 + (s.z - me.z) ** 2) -
            (fineSlots.includes(i) ? SWITCH_M : 0);
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        }
        picked[k] = best;
      }
      for (const i of picked) changed ||= !fineSlots.includes(i);
      if (!changed) return;
      for (let k = 0; k < picked.length; k++) fineSlots[k] = picked[k] ?? -1;
      reindex();
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
