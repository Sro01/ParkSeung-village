import { snowmanTargets, type SnowTarget } from '@psv/game-core';
import { groundHeight, type MapDef, type Snowman, type SnowmanLook, type Vec2 } from '@psv/shared';
import { Matrix4, type Mesh } from 'three';
import type { SnowPuffs } from './snowPuffs';
import { buildSnowman } from './snowmanModel';
import { createSnowmenBuffer } from './snowmenBuffer';

const POP_MS = 260;
// 꾸미기를 닫은 뒤 서버가 같은 모습을 알려 줄 때까지 고른 모습을 붙들어 두는 시간
const SETTLE_MS = 1500;

const lookKey = (l: SnowmanLook) => `${l.face}|${l.hat}|${l.scarf}|${l.arms}`;

interface Entry {
  slot: number;
  key: string;
  x: number;
  y: number;
  z: number;
  /** 발치에서 모자 끝까지(m) */
  height: number;
}

export interface SnowmenLayer {
  readonly mesh: Mesh;
  readonly list: readonly Snowman[];
  /** 눈덩이가 맞는 몸(단마다 하나) */
  readonly bodies: readonly SnowTarget[];
  set(list: readonly Snowman[]): void;
  /** 꾸미는 동안 서버 답을 기다리지 않고 고른 모습으로 보인다. null이면 서버 모습을 따른다 */
  preview(id: string, look: SnowmanLook | null): void;
  /** 발치에서 모자 끝까지(m) */
  heightOf(id: string): number;
  /** me = 내 자리. 가까운 눈사람만 자세히 그린다 */
  update(dtMs: number, me: Vec2): void;
  dispose(): void;
}

/** 놓인 눈사람들. 단이나 꾸미기가 바뀐 것만 다시 만든다 */
export function createSnowmenLayer(map: MapDef, puffs: SnowPuffs): SnowmenLayer {
  const buffer = createSnowmenBuffer();
  const place = new Matrix4();
  const entries = new Map<string, Entry>();
  let list: readonly Snowman[] = [];
  let bodies: SnowTarget[] = [];
  let first = true;
  let popping: { x: number; y: number; z: number; ms: number } | null = null;
  let shown: { id: string; look: SnowmanLook; until: number } | null = null;

  const refresh = (s: Snowman) => {
    const look = shown?.id === s.id ? shown.look : s;
    const key = `${s.balls.map((r) => r.toFixed(3)).join(',')}|${lookKey(look)}`;
    const y = groundHeight(map, s);
    let e = entries.get(s.id);
    if (e?.key === key) return;
    const grew = !e || !e.key.startsWith(key.slice(0, key.indexOf('|') + 1));
    const fine = buildSnowman(s.balls, look, true);
    const height = fine.boundingBox?.max.y ?? 0;
    place.makeRotationY(s.ry).setPosition(s.x, y, s.z);
    const slot = buffer.write(e?.slot ?? -1, fine, buildSnowman(s.balls, look, false), place, s);
    if (!e) {
      e = { slot, key, x: s.x, y, z: s.z, height };
      entries.set(s.id, e);
    }
    e.key = key;
    e.height = height;
    // 들어왔을 때 이미 있던 것은 조용히 세워 둔다
    if (!grew || first) return;
    popping = { x: s.x, y, z: s.z, ms: POP_MS };
    puffs.burst(s.x, y + 0.3, s.z, 10, 1.6, 0.07);
  };

  const refreshId = (id: string) => {
    const s = list.find((x) => x.id === id);
    if (s) refresh(s);
  };

  return {
    mesh: buffer.mesh,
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
      for (const [id, e] of entries) {
        if (next.some((s) => s.id === id)) continue;
        puffs.burst(e.x, e.y + 0.6, e.z, 26, 2, 0.14);
        buffer.remove(e.slot);
        entries.delete(id);
      }
      next.forEach(refresh);
      first = false;
    },
    preview(id, look) {
      if (look) shown = { id, look, until: Infinity };
      else if (shown?.id === id) shown.until = performance.now() + SETTLE_MS;
      refreshId(id);
    },
    heightOf: (id) => entries.get(id)?.height ?? 0,
    update(dt, me) {
      if (shown && performance.now() > shown.until) {
        const { id } = shown;
        shown = null;
        refreshId(id);
      }
      buffer.focus(me);
      if (!popping) return;
      popping.ms = Math.max(0, popping.ms - dt);
      const t = 1 - popping.ms / POP_MS;
      // 눌렸다가 제 모양으로 돌아온다
      buffer.pop(popping.x, popping.z, popping.y, Math.sin(t * Math.PI * 2) * 0.14 * (1 - t));
      if (popping.ms === 0) popping = null;
    },
    dispose() {
      entries.clear();
      buffer.dispose();
    },
  };
}
