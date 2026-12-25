import { snowmanTargets, type SnowTarget } from '@psv/game-core';
import { groundHeight, type MapDef, type Snowman, type SnowmanLook } from '@psv/shared';
import { Group, Mesh, MeshLambertMaterial } from 'three';
import type { SnowPuffs } from './snowPuffs';
import { buildSnowman } from './snowmanModel';

const POP_MS = 260;
// 꾸미기를 닫은 뒤 서버가 같은 모습을 알려 줄 때까지 고른 모습을 붙들어 두는 시간
const SETTLE_MS = 1500;

const lookKey = (l: SnowmanLook) => `${l.face}|${l.hat}|${l.scarf}|${l.arms}`;

interface Entry {
  mesh: Mesh;
  key: string;
  popMs: number;
}

export interface SnowmenLayer {
  readonly root: Group;
  readonly list: readonly Snowman[];
  /** 눈덩이가 맞는 몸(단마다 하나) */
  readonly bodies: readonly SnowTarget[];
  set(list: readonly Snowman[]): void;
  /** 꾸미는 동안 서버 답을 기다리지 않고 고른 모습으로 보인다. null이면 서버 모습을 따른다 */
  preview(id: string, look: SnowmanLook | null): void;
  /** 발치에서 모자 끝까지(m) */
  heightOf(id: string): number;
  update(dtMs: number): void;
  dispose(): void;
}

/** 놓인 눈사람들. 하나가 드로우콜 하나이고, 단이나 꾸미기가 바뀔 때만 다시 만든다 */
export function createSnowmenLayer(map: MapDef, puffs: SnowPuffs): SnowmenLayer {
  const root = new Group();
  root.name = 'Snowmen';
  const material = new MeshLambertMaterial({ vertexColors: true });
  const entries = new Map<string, Entry>();
  let list: readonly Snowman[] = [];
  let bodies: SnowTarget[] = [];
  let first = true;
  let shown: { id: string; look: SnowmanLook; until: number } | null = null;

  const refresh = (s: Snowman) => {
    const look = shown?.id === s.id ? shown.look : s;
    const key = `${s.balls.map((r) => r.toFixed(3)).join(',')}|${lookKey(look)}`;
    const y = groundHeight(map, s);
    let e = entries.get(s.id);
    if (e?.key === key) return;
    const grew = !e || !e.key.startsWith(key.slice(0, key.indexOf('|') + 1));
    const geometry = buildSnowman(s.balls, look);
    if (!e) {
      e = { mesh: new Mesh(geometry, material), key, popMs: 0 };
      e.mesh.name = 'Snowman';
      e.mesh.position.set(s.x, y, s.z);
      e.mesh.rotation.y = s.ry;
      entries.set(s.id, e);
      root.add(e.mesh);
    } else {
      e.mesh.geometry.dispose();
      e.mesh.geometry = geometry;
      e.key = key;
    }
    // 들어왔을 때 이미 있던 것은 조용히 세워 둔다
    if (!grew || first) return;
    e.popMs = POP_MS;
    puffs.burst(s.x, y + 0.3, s.z, 10, 1.6, 0.07);
  };

  const refreshId = (id: string) => {
    const s = list.find((x) => x.id === id);
    if (s) refresh(s);
  };

  return {
    root,
    get list() {
      return list;
    },
    get bodies() {
      return bodies;
    },
    set(next) {
      list = next;
      bodies = next.flatMap((s) => snowmanTargets(s, groundHeight(map, s)));
      const mine = next.find((s) => s.id === shown?.id);
      if (shown && shown.until !== Infinity && mine && lookKey(mine) === lookKey(shown.look))
        shown = null;
      next.forEach(refresh);
      for (const [id, e] of entries) {
        if (next.some((s) => s.id === id)) continue;
        const { x, y, z } = e.mesh.position;
        puffs.burst(x, y + 0.6, z, 26, 2, 0.14);
        e.mesh.removeFromParent();
        e.mesh.geometry.dispose();
        entries.delete(id);
      }
      first = false;
    },
    preview(id, look) {
      if (look) shown = { id, look, until: Infinity };
      else if (shown?.id === id) shown.until = performance.now() + SETTLE_MS;
      refreshId(id);
    },
    heightOf: (id) => entries.get(id)?.mesh.geometry.boundingBox?.max.y ?? 0,
    update(dt) {
      if (shown && performance.now() > shown.until) {
        const { id } = shown;
        shown = null;
        refreshId(id);
      }
      for (const e of entries.values()) {
        if (e.popMs <= 0) continue;
        e.popMs = Math.max(0, e.popMs - dt);
        const t = 1 - e.popMs / POP_MS;
        // 눌렸다가 제 모양으로 돌아온다
        const squash = Math.sin(t * Math.PI * 2) * 0.14 * (1 - t);
        e.mesh.scale.set(1 + squash, 1 - squash, 1 + squash);
      }
    },
    dispose() {
      for (const e of entries.values()) e.mesh.geometry.dispose();
      entries.clear();
      material.dispose();
    },
  };
}
