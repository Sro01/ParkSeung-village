import {
  firstSnowTarget,
  flightEnd,
  isWarm,
  snowballAt,
  snowObstacles,
  throwPath,
  type SnowTarget,
} from '@psv/game-core';
import { clientMessageSchemas, isWalkable, MAPS, snowRounded, type Vec2 } from '@psv/shared';
import { expect, test } from 'vitest';
import { createSnowAiming, type AimScene } from './snowAiming';
import { createSnowMarks, type SnowMarks } from './snowMarks';

const map = MAPS.xmas;
const obstacles = snowObstacles(map);

const person = (x: number, z: number) => ({
  x,
  z,
  y: 0,
  vx: 0,
  vz: 0,
  r: 0.45,
  y0: 0,
  y1: 1.8,
});
type Person = ReturnType<typeof person>;

const sceneAt = (at: Vec2, ahead: number, patch: Partial<AimScene> = {}): AimScene => ({
  from: { ...at, y: 0 },
  ahead,
  people: [],
  bodies: [],
  snowmen: [],
  able: true,
  ready: true,
  look: null,
  ...patch,
});

/** 그린 것을 그대로 모은다 */
function record() {
  type Mark = { x: number; y: number; z: number; hollow: number };
  const flat: Mark[] = [];
  const facing: Mark[] = [];
  const marks = {
    flat: (x: number, y: number, z: number, _: number, hollow: number, _t: unknown, a: number) =>
      a > 0.01 && hollow > 0 && flat.push({ x, y, z, hollow }),
    facing: (x: number, y: number, z: number, _: number, hollow: number) =>
      facing.push({ x, y, z, hollow }),
  } as unknown as SnowMarks;
  return {
    marks,
    flat,
    rings: () => facing.filter((m) => m.hollow > 0),
    dots: () => facing.filter((m) => m.hollow === 0),
  };
}

/** 걸어 다닐 수 있고 따뜻하지 않은 자리를 맵 전체에서 고르게 */
const spots: Vec2[] = [];
for (let z = 3.5; z < map.depthCells; z += 5)
  for (let x = 2.5; x < map.widthCells; x += 5)
    if (isWalkable(map, { x, z }) && !isWarm(map, { x, z })) spots.push({ x, z });

/** 서버가 받은 ry·lift로 판정하는 순서 그대로 */
function serverLands(at: Vec2, ry: number, lift: number, bodies: readonly SnowTarget[]) {
  const msg = clientMessageSchemas.throwSnow.parse({ ry, lift });
  const raw = throwPath({ ...at, y: 0 }, msg.ry, msg.lift);
  const path = { ...raw };
  let key: keyof typeof path;
  for (key in path) path[key] = snowRounded(path[key]);
  const end = flightEnd(map, obstacles, at, path);
  // 서버는 33ms마다 이어서 본다
  for (let t = 0; t < end.t; t += 0.033) {
    const hit = firstSnowTarget(path, t, Math.min(end.t, t + 0.033), bodies);
    if (hit) return { at: hit.at, body: hit.target as SnowTarget | null };
  }
  return { at: end.at, body: null };
}

test('예측선이 끝나는 곳은 서버가 터뜨리는 곳이다: 맵 전체에서 방향과 세기를 바꿔 가며', () => {
  let [ground, walls, bodies] = [0, 0, 0];
  spots.forEach((at, i) => {
    for (let k = 0; k < 12; k++) {
      const a = (k * Math.PI) / 6 + i;
      const target = person(at.x + Math.sin(a) * 4, at.z + Math.cos(a) * 4);
      const list = k % 3 === 0 ? [target] : [];
      const aiming = createSnowAiming(map, obstacles);
      // ahead = a이고 위로 끌면 a 쪽으로 던진다
      aiming.drag({ x: 0, y: -1, power: ((i + k) % 5) / 4 });
      aiming.update(16, sceneAt(at, a, { bodies: list }));
      const { marks, flat, rings, dots } = record();
      aiming.draw(marks);
      const shot = aiming.release()!;
      const real = serverLands(at, shot.ry, shot.lift, list);
      const off = (m: Vec2) => Math.hypot(m.x - real.at.x, m.z - real.at.z);
      if (real.body) {
        bodies += 1;
        expect(flat[0]).toMatchObject({ x: target.x, z: target.z });
        expect(off(rings()[0]!)).toBeLessThan(0.36);
      } else if (real.at.y <= 0.05) {
        ground += 1;
        expect(rings()).toEqual([]);
        expect(off(flat[0]!)).toBeLessThan(0.05);
      } else {
        walls += 1;
        // 세운 고리는 면에 묻히지 않게 0.3m 당겨 그린다
        expect(off(rings()[0]!)).toBeCloseTo(0.3, 1);
        expect(rings()[0]!.y).toBeCloseTo(real.at.y, 1);
      }
      // 점선은 끝난 곳을 넘어가지 않는다
      const reach = Math.hypot(real.at.x - at.x, real.at.z - at.z);
      for (const d of dots())
        expect(Math.hypot(d.x - at.x, d.z - at.z)).toBeLessThanOrEqual(reach + 0.05);
    }
  });
  expect(Math.min(ground, walls, bodies)).toBeGreaterThan(20);
});

test('화면 위로 끌면 카메라 앞, 오른쪽으로 끌면 카메라 오른쪽으로 던진다', () => {
  const aiming = createSnowAiming(map, obstacles);
  // 카메라가 +Z 쪽에서 -Z를 본다: 앞 = -Z, 오른쪽 = +X
  aiming.update(16, sceneAt({ x: 0, z: 0 }, Math.PI));
  const toward = (x: number, y: number) => {
    aiming.drag({ x, y, power: 1 });
    const { ry } = aiming.release()!;
    return [Math.round(Math.sin(ry)), Math.round(Math.cos(ry))].map((v) => v + 0);
  };
  expect([toward(0, -1), toward(1, 0), toward(0, 1), toward(-1, 0)]).toEqual([
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ]);
});

test('고리는 톡 눌렀을 때 겨눠질 사람 발밑에 뜨고, 끄는 동안과 아무도 없을 때는 없다', () => {
  const at = spots.find((s) => throwClear(s))!;
  const aiming = createSnowAiming(map, obstacles);
  const one: Person = person(at.x, at.z + 4);
  const people = [one];
  const scene = sceneAt(at, 0, { people, bodies: people });
  const ringsNow = () => {
    for (let i = 0; i < 60; i++) aiming.update(16, scene);
    const { marks, flat } = record();
    aiming.draw(marks);
    return flat;
  };
  expect(ringsNow()).toMatchObject([{ x: one.x, z: one.z }]);
  const { ry, lift } = aiming.auto();
  expect(serverLands(at, ry, lift, people).body).toBe(one);
  aiming.drag(null);
  expect(ringsNow()).toEqual([]);
  expect(aiming.release()).toBeNull();
  people.length = 0;
  expect(ringsNow()).toEqual([]);
  expect(aiming.auto().ry).toBe(0);
});

function throwClear(at: Vec2): boolean {
  return flightEnd(map, obstacles, at, throwPath({ ...at, y: 0 }, 0, 0)).t > 0.4;
}

test('사이에 눈사람이 있으면 그 사람은 겨누지 않는다', () => {
  const at = spots.find((s) => throwClear(s))!;
  const aiming = createSnowAiming(map, obstacles);
  const people = [person(at.x, at.z + 5)];
  const snowman = { x: at.x, z: at.z + 2.5, r: 0.7, y0: 0, y1: 1.7 };
  aiming.update(100, sceneAt(at, 0, { people, snowmen: [snowman] }));
  expect(aiming.auto().lift).toBe(0.28);
});

test('자국 버퍼는 담긴 만큼만 그리고, 넘치면 버린다', () => {
  const marks = createSnowMarks();
  marks.begin();
  for (let i = 0; i < 500; i++)
    marks.facing(
      snowballAt(throwPath({ x: 0, y: 0, z: 0 }, 0, 0), i, { x: 0, y: 0, z: 0 }).x,
      0,
      0,
      1,
      0,
      [1, 1, 1],
      1,
    );
  marks.end();
  expect(marks.mesh.visible).toBe(true);
  marks.begin();
  marks.end();
  expect(marks.mesh.visible).toBe(false);
  marks.dispose();
});

/** 선 자리에서 yaw(월드 방향)·pitch(위가 +)로 보는 눈 */
const lookFrom = (at: Vec2, yaw: number, pitch: number) => ({
  eye: { x: at.x, y: 1.55, z: at.z },
  dir: {
    x: Math.sin(yaw) * Math.cos(pitch),
    y: Math.sin(pitch),
    z: Math.cos(yaw) * Math.cos(pitch),
  },
});

test('1인칭: 끌어 겨눈 길의 끝은 서버가 터뜨리는 곳이고, 닿는 땅이면 조준점이 가리킨 곳이다', () => {
  let [ground, blocked, bodies, exact, grazed] = [0, 0, 0, 0, 0];
  spots.forEach((at, i) => {
    for (let k = 0; k < 12; k++) {
      const yaw = (k * Math.PI) / 6 + i;
      const pitch = -0.7 + (((i * 5 + k) % 10) / 10) * 1.1;
      const target = person(at.x + Math.sin(yaw) * 5, at.z + Math.cos(yaw) * 5);
      const list = k % 3 === 0 ? [target] : [];
      const aiming = createSnowAiming(map, obstacles);
      const look = lookFrom(at, yaw, pitch);
      aiming.drag({ x: 1, y: 0, power: 0.3 });
      aiming.update(16, sceneAt(at, yaw, { bodies: list, people: list, look }));
      expect(aiming.facing).toBeNull();
      const { marks, flat, rings } = record();
      aiming.draw(marks);
      const shot = aiming.release()!;
      const real = serverLands(at, shot.ry, shot.lift, list);
      const off = (m: Vec2) => Math.hypot(m.x - real.at.x, m.z - real.at.z);
      // 소품 모서리를 1mm 차이로 스치는 길은 서버의 반올림에 따라 걸리기도 한다
      if (real.body && flat[0]?.x !== target.x) grazed += 1;
      else if (real.body) bodies += 1;
      else if (real.at.y <= 0.05) {
        ground += 1;
        expect(off(flat[0]!)).toBeLessThan(0.05);
        const seen = (-1.55 / look.dir.y) * Math.cos(pitch);
        const landed = Math.hypot(real.at.x - at.x, real.at.z - at.z);
        // 손 바로 앞의 땅에는 내리꽂을 수 없어 조금 더 멀리 닿는다
        if (pitch < 0 && seen > 2.2 && seen < 15 && Math.abs(seen - landed) < 0.05) exact += 1;
      } else {
        blocked += 1;
        expect(off(rings()[0]!)).toBeCloseTo(0.3, 1);
      }
    }
  });
  expect(Math.min(ground, blocked, bodies)).toBeGreaterThan(20);
  expect(exact).toBeGreaterThan(40);
  expect(grazed).toBeLessThan(3);
});

test('1인칭에서 톡 누르면 조준점 가까이의 사람이 맞고, 조준점에 고리가 둘린다. 눈사람을 겨누면 끌려가지 않는다', () => {
  let locked = 0;
  spots.forEach((at, i) => {
    const yaw = i;
    const d = 2 + (i % 11);
    const people = [person(at.x + Math.sin(yaw) * d, at.z + Math.cos(yaw) * d)];
    const aiming = createSnowAiming(map, obstacles);
    const look = lookFrom(at, yaw + 0.1, -0.05);
    aiming.update(100, sceneAt(at, yaw, { people, bodies: people, look }));
    const { marks, rings, dots } = record();
    aiming.draw(marks);
    expect(dots()).toHaveLength(1);
    // 화면 가운데
    const [cross] = dots();
    expect(cross!.x).toBeCloseTo(look.eye.x + look.dir.x * 2);
    if (rings().length === 0) return;
    locked += 1;
    const { ry, lift } = aiming.auto();
    expect(serverLands(at, ry, lift, people).body).toBe(people[0]);
  });
  expect(locked).toBeGreaterThan(20);

  const at = spots.find((s) => throwClear(s))!;
  const snowman = { x: at.x, z: at.z + 4, r: 0.7, y0: 0, y1: 1.7 };
  const people = [person(at.x + 0.9, at.z + 7)];
  const aiming = createSnowAiming(map, obstacles);
  const bodies = [...people, snowman];
  const look = lookFrom(at, 0, -0.1);
  aiming.update(100, sceneAt(at, 0, { people, bodies, snowmen: [snowman], look }));
  const { ry, lift } = aiming.auto();
  expect(ry).toBeCloseTo(0);
  expect(serverLands(at, ry, lift, bodies).body).toBe(snowman);
});
