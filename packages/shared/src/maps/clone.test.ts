import { describe, expect, test } from 'vitest';
import { CLONE_TUNING } from '../cloneTuning';
import { CLONE_MAP_IDS } from '../ids';
import { CLONE_MAPS, type CloneMapDef } from './clone';
import { cellOf, isWalkable, propCells, propRect, surfaceAt } from './grid';
import { PROP_FOOTPRINTS, type Vec2 } from './types';

// 그릇 둘레에 이만큼(칸)은 비어 있어 여러 방향에서 다가가고 지켜볼 수 있다
const BOWL_CLEAR = 2;
// 서로 떨어진 막힌 덩어리 사이에 두는 최소 빈 칸(씅질이 두 마리가 나란히 지나는 폭)
const PASSAGE = 2;

const inRect = (p: Vec2, r: { min: Vec2; max: Vec2 }) =>
  p.x > r.min.x && p.x < r.max.x && p.z > r.min.z && p.z < r.max.z;

/** 통행 칸 가운데들 */
function openCells(map: CloneMapDef): Vec2[] {
  return map.blocked.flatMap((row, z) =>
    [...row].flatMap((c, x) => (c === '.' ? [{ x: x + 0.5, z: z + 0.5 }] : [])),
  );
}

/** 막힌 칸을 대각선까지 이어진 덩어리 번호로 나눈다 */
function blockedGroups(map: CloneMapDef): Map<string, number> {
  const group = new Map<string, number>();
  const blocked = (x: number, z: number) => map.blocked[z]?.[x] === '#';
  let next = 0;
  for (let z = 0; z < map.depthCells; z++)
    for (let x = 0; x < map.widthCells; x++) {
      if (!blocked(x, z) || group.has(`${x},${z}`)) continue;
      const stack: [number, number][] = [[x, z]];
      group.set(`${x},${z}`, next);
      for (let at = stack.pop(); at; at = stack.pop())
        for (let dz = -1; dz <= 1; dz++)
          for (let dx = -1; dx <= 1; dx++) {
            const [nx, nz] = [at[0] + dx, at[1] + dz];
            if (!blocked(nx, nz) || group.has(`${nx},${nz}`)) continue;
            group.set(`${nx},${nz}`, next);
            stack.push([nx, nz]);
          }
      next++;
    }
  return group;
}

for (const id of CLONE_MAP_IDS) {
  const map = CLONE_MAPS[id];
  describe(map.id, () => {
    test('40×30 격자이고 가장자리는 모두 막힘', () => {
      expect([map.id, map.widthCells, map.depthCells, map.cellSize]).toEqual([id, 40, 30, 1]);
      expect(map.blocked).toHaveLength(map.depthCells);
      map.blocked.forEach((r) => expect(r).toMatch(/^#[#.]{38}#$/));
      expect(map.blocked[0]).toBe('#'.repeat(map.widthCells));
      expect(map.blocked.at(-1)).toBe('#'.repeat(map.widthCells));
    });

    test('통행 칸이 하나로 이어짐', () => {
      const open = openCells(map);
      const key = (p: Vec2) => `${p.x},${p.z}`;
      const seen = new Set([key(open[0]!)]);
      const queue = [open[0]!];
      for (let at = queue.pop(); at; at = queue.pop())
        for (const [dx, dz] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          const n = { x: at.x + dx, z: at.z + dz };
          if (!isWalkable(map, n) || seen.has(key(n))) continue;
          seen.add(key(n));
          queue.push(n);
        }
      expect(seen.size).toBe(open.length);
    });

    test('한 칸짜리 틈이 없다', () => {
      const cells = [...blockedGroups(map)].map(([k, g]) => {
        const [x = 0, z = 0] = k.split(',').map(Number);
        return { x, z, g };
      });
      const narrow = cells.flatMap((a) =>
        cells
          .filter((b) => a.g < b.g && Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) <= PASSAGE)
          .map((b) => `(${a.x},${a.z})~(${b.x},${b.z})`),
      );
      expect(narrow).toEqual([]);
    });

    test('북어 그릇 네 개는 네 구석에 있고 둘레가 트여 있다', () => {
      const w = map.widthCells;
      const d = map.depthCells;
      const corners = map.bowls.map((b) => `${b.x < w / 2 ? 'W' : 'E'}${b.z < d / 2 ? 'N' : 'S'}`);
      expect(new Set(corners).size).toBe(4);
      for (const bowl of map.bowls) {
        const { cx, cz } = cellOf(map, bowl);
        for (let dz = -BOWL_CLEAR; dz <= BOWL_CLEAR; dz++)
          for (let dx = -BOWL_CLEAR; dx <= BOWL_CLEAR; dx++)
            expect(map.blocked[cz + dz]?.[cx + dx], `${bowl.x},${bowl.z} ${dx},${dz}`).toBe('.');
      }
    });

    test('그릇 소품이 그릇 좌표에 있고 길을 막지 않는다', () => {
      const bowls = map.props.filter((p) => p.kind === 'clone_bowl');
      expect(bowls.map((p) => p.at)).toEqual(map.bowls.map(({ x, z }) => ({ x, z })));
      expect(PROP_FOOTPRINTS.clone_bowl.walkable).toBe(true);
    });

    test('그릇마다 알림에 쓸 이름이 다르다', () => {
      const names = map.bowls.map((b) => b.name.trim()).filter(Boolean);
      expect(new Set(names).size).toBe(4);
    });

    test('시작 자리가 가장 많은 인원의 몇 곱절이다', () => {
      const bowls = new Set(map.bowls.map((b) => `${b.x},${b.z}`));
      const spawns = openCells(map).filter(
        (p) => !bowls.has(`${p.x},${p.z}`) && !map.noSpawn.some((r) => inRect(p, r)),
      );
      const cats = CLONE_TUNING.room.maxPlayers + CLONE_TUNING.clones.count;
      expect(spawns.length).toBeGreaterThan(cats * 10);
    });

    test('소품은 격자 안에 있고 회전은 90도 단위', () => {
      for (const prop of map.props) {
        const { min, max } = propRect(prop);
        expect(Math.min(min.x, min.z), prop.kind).toBeGreaterThanOrEqual(0);
        expect(max.x, prop.kind).toBeLessThanOrEqual(map.widthCells);
        expect(max.z, prop.kind).toBeLessThanOrEqual(map.depthCells);
        const quarter = prop.rotY / (Math.PI / 2);
        expect(Math.abs(quarter - Math.round(quarter))).toBeLessThan(1e-9);
      }
    });

    test('통과 불가 소품의 발자국은 모두 막힘', () => {
      for (const prop of map.props) {
        if (PROP_FOOTPRINTS[prop.kind].walkable) continue;
        for (const { cx, cz } of propCells(map, prop))
          expect(map.blocked[cz]?.[cx], `${prop.kind} @ ${cx},${cz}`).toBe('#');
      }
    });

    test('칸 단위 길이의 막는 소품은 끝이 칸 경계에 맞는다', () => {
      // 어긋나면 씅질이가 보이는 끝보다 앞에서 멈춘다. 울타리 두께처럼 칸보다 얇은 쪽은 뺀다
      for (const prop of map.props) {
        if (PROP_FOOTPRINTS[prop.kind].walkable) continue;
        const { min, max } = propRect(prop);
        for (const [from, to] of [
          [min.x, max.x],
          [min.z, max.z],
        ] as const) {
          if (to - from < 1 || !Number.isInteger(to - from)) continue;
          expect(Number.isInteger(from), `${prop.kind} @ ${prop.at.x},${prop.at.z}`).toBe(true);
        }
      }
    });

    test('바닥이 맵 전체를 덮는다', () => {
      for (const p of openCells(map)) expect(surfaceAt(map, p)).not.toBeNull();
    });
  });
}

describe('분신 씅질이 맵의 중심물', () => {
  test('광장은 가운데에 이장님 석상이 있다', () => {
    const statues = CLONE_MAPS.clonePlaza.props.filter((p) => p.kind === 'clone_statue');
    expect(statues.map((p) => p.at)).toEqual([{ x: 20, z: 15 }]);
  });

  test('거실 가운데 탁자는 밑이 뚫려 있고 다리만 막으며, 밑에서는 시작하지 않는다', () => {
    const map = CLONE_MAPS.cloneLiving;
    const table = map.props.find((p) => p.kind === 'clone_table');
    if (!table) throw new Error('탁자가 없다');
    expect(table.at).toEqual({ x: 20, z: 15 });
    const { min, max } = propRect(table);
    expect(map.noSpawn).toContainEqual({ min, max });
    const under = propCells(map, table).filter(({ cx, cz }) => map.blocked[cz]?.[cx] === '#');
    expect(under).toHaveLength(4);
    expect(isWalkable(map, table.at)).toBe(true);
  });
});
