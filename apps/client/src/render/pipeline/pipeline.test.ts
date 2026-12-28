import {
  Box3,
  BoxGeometry,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  Scene,
  ShaderChunk,
  ShaderLib,
  Vector3,
  Vector4,
  type WebGLRenderer,
} from 'three';
import { MAP_IDS, MAPS } from '@psv/shared';
import { describe, expect, it } from 'vitest';
import { applyMood } from './applyMood';
import { installChunks } from './chunks';
import { glowSpots, islandCenters } from './glowSpots';
import { flickerAt, MAX_LAMPS, moodOf } from './mood';
import { createPipeline } from './pipeline';
import { fitAround, fitToBox, groundFocus, shadowMatrix, mapShape } from './shadowMath';
import {
  bakeGroundGlow,
  bakeSurfaceMap,
  BORDER_RANGE,
  KIND_INDEX,
  TEXELS_PER_M,
} from './surfaceMap';
import { values } from './uniforms';

const SUN = new Vector3(-0.5, 0.6, 0.6).normalize();

describe('그림자 카메라 맞춤', () => {
  it('상자의 모든 꼭짓점이 지도 안에 들어온다', () => {
    const box = new Box3(new Vector3(0, 0, 0), new Vector3(100, 8, 40));
    const cam = new OrthographicCamera();
    fitToBox(cam, SUN, box);
    const m = shadowMatrix(cam, new Matrix4());
    for (let i = 0; i < 8; i++) {
      const p = new Vector4(i & 1 ? 100 : 0, i & 2 ? 8 : 0, i & 4 ? 40 : 0, 1).applyMatrix4(m);
      for (const v of [p.x, p.y, p.z]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });

  it('가로·세로로 놓인 처마는 높이가 달라도 그림자 지도의 칸과 나란하고, 광선을 따라가면 같은 칸이다', () => {
    const cam = new OrthographicCamera();
    fitToBox(cam, SUN, new Box3(new Vector3(0, 0, 0), new Vector3(100, 8, 40)));
    const m = shadowMatrix(cam, new Matrix4());
    const at = (x: number, y: number, z: number) => new Vector4(x, y, z, 1).applyMatrix4(m);
    const from = at(20, 3, 9);
    expect(at(26, 3, 9).y).toBeCloseTo(from.y, 9);
    expect(at(20, 3, 15).x).toBeCloseTo(from.x, 9);
    const lit = at(20 - SUN.x * 2, 3 - SUN.y * 2, 9 - SUN.z * 2);
    expect(lit.x).toBeCloseTo(from.x, 9);
    expect(lit.y).toBeCloseTo(from.y, 9);
    expect(lit.z).toBeGreaterThan(from.z);
  });

  it('걸어서 조금 움직여도 고정된 점은 지도 한 칸의 정수배만큼만 옮겨진다', () => {
    const cam = new OrthographicCamera();
    const m = new Matrix4();
    const texels = 1024;
    const at = (x: number) => {
      fitAround(cam, SUN, new Vector3(x, 0, 5), 20, texels, 60);
      return new Vector4(3, 0, 4, 1).applyMatrix4(shadowMatrix(cam, m));
    };
    const a = at(2);
    for (const x of [2.003, 2.017, 2.2, 3.37]) {
      const b = at(x);
      for (const moved of [(b.x - a.x) * texels, (b.y - a.y) * texels])
        expect(Math.abs(moved - Math.round(moved))).toBeLessThan(1e-2);
    }
  });

  it('화면 가운데 바닥을 따라가되 정한 거리를 넘지 않는다', () => {
    const out = new Vector3();
    groundFocus(new Vector3(0, 4, 0), new Vector3(0, -0.8, -0.6), 10, out);
    expect(out.y).toBeCloseTo(0);
    expect(out.z).toBeCloseTo(-3);
    groundFocus(new Vector3(0, 4, 0), new Vector3(0, 0.1, -1).normalize(), 10, out);
    expect(out.length()).toBeLessThan(11.5);
  });
});

describe('지면 정보 지도', () => {
  const rects = [
    { kind: 'grass', min: { x: 0, z: 0 }, max: { x: 10, z: 10 } },
    { kind: 'road', min: { x: 0, z: 4 }, max: { x: 10, z: 10 } },
  ] as const;
  const at = (map: ReturnType<typeof bakeSurfaceMap>, x: number, z: number) => {
    const i = (Math.floor(z * TEXELS_PER_M) * map.width + Math.floor(x * TEXELS_PER_M)) * 4;
    return map.data.slice(i, i + 4);
  };

  it('경계까지의 거리와 건너편 종류를 양쪽에서 안다', () => {
    const map = bakeSurfaceMap(10, 10, rects, []);
    const grass = at(map, 5, 3.1);
    const road = at(map, 5, 4.9);
    expect(grass[0]).toBe(KIND_INDEX.road);
    expect(road[0]).toBe(KIND_INDEX.grass);
    expect(((grass[1] ?? 0) / 255) * BORDER_RANGE).toBeCloseTo(0.9, 0);
    expect(((road[1] ?? 0) / 255) * BORDER_RANGE).toBeCloseTo(0.9, 0);
    expect(at(map, 5, 9)[1]).toBe(255);
  });

  it('돌려 놓은 물체 둘레만 어둡다', () => {
    const box = { x: 5, z: 5, rotY: Math.PI / 2, halfW: 2, halfD: 0.25, reach: 0.5 };
    const map = bakeSurfaceMap(10, 10, rects, [box]);
    expect(at(map, 5, 6.5)[2]).toBeGreaterThan(200);
    expect(at(map, 6.5, 5)[2]).toBe(0);
  });

  it('전구 밑이 그 색으로 가장 밝고 멀면 어둡다', () => {
    const red = { x: 5, y: 1, z: 5, r: 1, g: 0.1, b: 0.1, radius: 0.05 };
    const { data, width } = bakeGroundGlow(10, 10, [red], 1);
    const px = (x: number, z: number) => data.slice((z * 2 * width + x * 2) * 4).slice(0, 3);
    const [r = 0, g = 0] = px(5, 5);
    expect(r).toBeGreaterThan(g);
    expect(r).toBeGreaterThan(px(7, 5)[0] ?? 0);
    expect(px(9, 9)[0]).toBe(0);
  });
});

describe('빛나는 덩어리', () => {
  /** x만큼 옮긴 작은 삼각형 두 개(정점은 갈라져 있다) */
  const bulb = (x: number) =>
    [0, 0, 0, 0.05, 0, 0, 0, 0.05, 0, 0.05, 0, 0, 0.05, 0.05, 0, 0, 0.05, 0].map((v, i) =>
      i % 3 === 0 ? v + x : v,
    );
  const pos = [...bulb(0), ...bulb(0.3)];
  const index = pos.slice(0, 12).map((_, i) => i);
  const color = Array.from({ length: 12 }, (_, i) =>
    i < 6 ? [1, 0, 0, 0.25] : [0, 1, 0, 0.75],
  ).flat();

  it('반짝이 전구는 한 알씩 색과 위상을 지킨다', () => {
    const spots = glowSpots(pos, color, index, true);
    expect(spots.map((s) => [s.r, s.g, s.phase])).toEqual([
      [1, 0, 0.25],
      [0, 1, 0.75],
    ]);
  });

  it('가까운 창문 칸들은 번짐 하나로 합치고 위상을 쓰지 않는다', () => {
    const spots = glowSpots(pos, color, index, false);
    expect(spots).toHaveLength(1);
    expect(spots[0]?.phase).toBeLessThan(0);
  });

  it('정점마다 자기 전구의 가운데를 안다', () => {
    const c = islandCenters(pos, index);
    expect(c[0]).toBeCloseTo(0.025);
    expect(c[6 * 3]).toBeCloseTo(0.325);
  });
});

describe('분위기와 셰이더 청크', () => {
  it('모든 맵에 분위기가 있고 점광원은 셰이더가 더할 수 있는 수를 넘지 않는다', () => {
    for (const id of MAP_IDS) {
      expect(moodOf(id).lamps.length).toBeLessThanOrEqual(MAX_LAMPS);
      expect(moodOf(id).sun.dir[1]).toBeGreaterThan(0);
    }
  });

  it('크리스마스 점광원은 모닥불·가게·포털 아치의 자리를 따라간다', () => {
    const { treats, portals } = MAPS.xmas;
    const { lamps } = moodOf('xmas');
    const near = (at: { x: number; z: number } | undefined) =>
      lamps.some((l) => at && Math.hypot(l.x - at.x, l.z - at.z) <= 1.1);
    expect(lamps).toHaveLength(6);
    for (const at of [treats?.fire, treats?.cocoa, portals[0]?.at]) expect(near(at)).toBe(true);
  });

  it('점광원은 네 등씩 묶여 실리고, 맵을 옮기면 앞 맵의 등이 남지 않는다', () => {
    const lampOf = (i: number) =>
      [0, 4, 8, 12].map((row) => values.lampAt[(i >> 2) * 16 + row + (i & 3)] ?? NaN);
    const xmas = moodOf('xmas');
    applyMood(xmas);
    xmas.lamps.forEach((l, i) => {
      [l.x, l.y, l.z, 1 / l.radius ** 2].forEach((v, k) => expect(lampOf(i)[k]).toBeCloseTo(v, 4));
    });
    applyMood({ ...xmas, lamps: [] });
    for (let i = 0; i < MAX_LAMPS; i++) {
      const [x = 0, y = 0, z = 0, fall = 0] = lampOf(i);
      // 지도 어디에 서도(200m 안) 빛이 닿지 않는다
      expect(1 - Math.max(0, y - 200) ** 2 * fall).toBeLessThan(0);
      expect([x, z]).toEqual([0, 0]);
    }
  });

  it('일렁임은 정한 폭을 넘지 않고, 0이면 고정이다', () => {
    for (let t = 0; t < 20; t += 0.13) expect(Math.abs(flickerAt(t, 1, 0) - 1)).toBeLessThan(0.23);
    expect(flickerAt(3, 0, 1)).toBe(1);
  });

  it('three의 청크를 두 번 불러도 한 번만 바꾸고 모든 재질에 우리 값을 넣는다', () => {
    installChunks();
    const once = ShaderChunk.lights_fragment_begin;
    installChunks();
    expect(ShaderChunk.lights_fragment_begin).toBe(once);
    expect(once).toContain('psvShadow(');
    expect(ShaderLib.lambert.uniforms).toHaveProperty('psvStaticMap');
    expect(ShaderLib.standard.uniforms).toHaveProperty('psvStaticMap');
  });
});

it('긴 맵의 그림자 지도는 칸 수를 그대로 두고 긴 쪽에 더 나눠 준다', () => {
  expect(mapShape(103, 37, 2048)).toEqual([4096, 1024]);
  expect(mapShape(37, 103, 2048)).toEqual([1024, 4096]);
  expect(mapShape(60, 50, 2048)).toEqual([2048, 2048]);
});

it('그림자를 그리다 던져도 렌더 타깃과 재질을 되돌린다', () => {
  let bound: unknown = null;
  const renderer = {
    info: { reset() {} },
    domElement: document.createElement('canvas'),
    initRenderTarget() {},
    initTexture() {},
    getRenderTarget: () => bound,
    setRenderTarget: (target: unknown) => (bound = target),
    render() {
      if (bound) throw new Error('그림자 실패');
    },
  } as unknown as WebGLRenderer;
  const material = new MeshLambertMaterial();
  const mesh = new Mesh(new BoxGeometry(), material);
  const scene = new Scene().add(mesh);

  const pipeline = createPipeline(renderer);
  expect(() => pipeline.render(scene, new PerspectiveCamera(), 16)).toThrow('그림자 실패');
  expect(bound).toBeNull();
  expect(mesh.material).toBe(material);
  pipeline.dispose();
});
