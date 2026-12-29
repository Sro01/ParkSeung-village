import { isWalkable, type GateSpot, type MapDef, type MapId, type Vec2 } from '@psv/shared';
import { findPath } from './pathfinding';

// 가장 먼 자리도 포털에서 2m 안이라, 눈사람이 못 서는 원(SNOWMAN_KEEP_CLEAR_M)과 버튼 거리를 벗어나지 않는다
const AHEAD_MIN_M = 1;
const AHEAD_MAX_M = 1.6;
const SIDE_M = 1.1;
// 게임 아치에서는 옆으로 비켜 서야 이름표가 간판과 버튼에 겹치지 않는다. 반대쪽은 나무가 카메라 앞을 가린다
const CLONE_SIDE_MIN_M = 0.8;
const TRIES = 20;

/**
 * 포털·아치로 넘어온 사람이 서는 자리: 바로 앞에 등지고 선다. 여럿이 겹치지 않게 조금 흩는다.
 * 스폰까지 걸어갈 수 있는 빈자리가 없으면 null
 */
function gateArrival(
  map: MapDef,
  { at, rotY }: GateSpot,
  random: () => number,
  sideMin = -SIDE_M,
): (Vec2 & { ry: number }) | null {
  const sin = Math.sin(rotY);
  const cos = Math.cos(rotY);
  for (let i = 0; i < TRIES; i++) {
    const ahead = AHEAD_MIN_M + random() * (AHEAD_MAX_M - AHEAD_MIN_M);
    const side = sideMin + random() * (SIDE_M - sideMin);
    const p = { x: at.x + sin * ahead + cos * side, z: at.z + cos * ahead - sin * side };
    if (isWalkable(map, p) && findPath(map, p, map.spawn)) return { ...p, ry: rotY };
  }
  return null;
}

/** `from`에서 포털로 넘어온 사람이 서는 자리: 그리로 돌아가는 포털 앞. 짝이 되는 포털이 없으면 null */
export function portalArrival(
  map: MapDef,
  from: MapId,
  random: () => number,
): (Vec2 & { ry: number }) | null {
  const portal = map.portals.find((p) => p.to === from);
  return portal ? gateArrival(map, portal, random) : null;
}

/** 게임에서 돌아온 사람이 서는 자리: 게임 아치 앞 왼쪽(아치를 등진 쪽에서). 아치가 없으면 null */
export function cloneArrival(map: MapDef, random: () => number): (Vec2 & { ry: number }) | null {
  return map.cloneGate ? gateArrival(map, map.cloneGate, random, CLONE_SIDE_MIN_M) : null;
}

/** 방금 포털이나 게임 아치를 등지고 선 자리인지(카메라 방향을 정한다) */
export function isPortalArrival(map: MapDef, me: Vec2 & { ry: number }): boolean {
  const reach = Math.hypot(AHEAD_MAX_M, SIDE_M) + 0.1;
  const gates: readonly GateSpot[] = map.cloneGate ? [...map.portals, map.cloneGate] : map.portals;
  return gates.some(
    ({ at, rotY }) =>
      Math.hypot(me.x - at.x, me.z - at.z) <= reach && Math.cos(me.ry - rotY) > 0.999,
  );
}
