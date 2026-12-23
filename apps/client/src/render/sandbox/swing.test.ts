import { MAPS, PROP_SEATS, SWING_PIVOT_Y, type MapDef } from '@psv/shared';
import { mapSeats } from '@psv/game-core';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Vector3 } from 'three';
import { expect, it } from 'vitest';
import type { GLTF } from '../assets';
import { createSwings } from './swing';

/** glb처럼 축을 원점으로 둔 판 두 개 */
function fakeSwing(): GLTF {
  const node = new Group();
  node.name = 'swing';
  (PROP_SEATS.swing ?? []).forEach((s, i) => {
    const seat = new Mesh(new BoxGeometry(0.1, 0.1, 0.1), new MeshBasicMaterial());
    seat.name = `swing_seat${i}`;
    seat.position.set(s.x, s.y, s.z);
    node.add(seat);
  });
  return { scene: node } as unknown as GLTF;
}

const map: MapDef = {
  ...MAPS.dong101,
  props: [{ kind: 'swing', at: { x: 9, z: 23 }, rotY: Math.PI / 2 }],
};
const at = () => ({ x: 0, y: 0, z: 0, tilt: 0 });

it('탄 자리만 줄 길이를 지키며 앞뒤로 흔들리고, 내리면 잦아들어 멈춘다', () => {
  const swings = createSwings(map, fakeSwing(), new MeshBasicMaterial());
  const [ridden, empty] = mapSeats(map);
  if (!ridden || !empty) throw new Error('그네 자리가 없다');
  const out = at();
  expect(swings.seat(ridden.key, out)).toBe(true);
  expect(out.x).toBeCloseTo(ridden.x);
  expect(out.y).toBeCloseTo(ridden.y);
  expect(out.z).toBeCloseTo(ridden.z);

  swings.setRiders(new Set([ridden.key, 'prop:0:9']));
  const mesh = swings.root.children[0]!;
  const tilts: number[] = [];
  for (let t = 0; t < 9000; t += 16) {
    swings.update(16);
    swings.seat(ridden.key, out);
    tilts.push(out.tilt);
    // 돌린 그네(rotY 90도)의 뒤는 -x다
    expect(Math.sign(ridden.x - out.x)).toBe(Math.sign(out.tilt));
    expect(new Vector3().setFromMatrixPosition(mesh.matrix).distanceTo(out as never)).toBeCloseTo(
      0,
    );
    const pivotY = ridden.y - PROP_SEATS.swing![0]!.y + SWING_PIVOT_Y;
    const length = SWING_PIVOT_Y - PROP_SEATS.swing![0]!.y;
    expect(Math.hypot(out.x - ridden.x, out.y - pivotY)).toBeCloseTo(length);
  }
  expect(Math.max(...tilts)).toBeGreaterThan(0.25);
  expect(Math.min(...tilts)).toBeLessThan(-0.25);
  swings.seat(empty.key, out);
  expect(out.tilt).toBe(0);

  swings.setRiders(new Set());
  for (let t = 0; t < 10_000; t += 16) swings.update(16);
  swings.seat(ridden.key, out);
  expect(out.tilt).toBe(0);
  expect(swings.seat('prop:0:9', out)).toBe(false);
});
