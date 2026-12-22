import { flee366Days, isPlausibleScore } from '@psv/game-core';
import { Group, InstancedMesh, Matrix4, Scene, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createActionStream } from '@/input/actions';
import { useMinigameHud } from '@/store/hud';
import { createFakeEngine, fakeGltf } from '../fakeEngine';
import { createCourse, obstacleX } from './course';
import { createFlee366 } from './index';
import { OBSTACLE_CAPACITY, VIEW_AHEAD, VIEW_BEHIND, createObstacleLayer } from './obstacles';
import { OBSTACLE_KINDS, PATTERNS } from './patterns';
vi.mock('@/render/assets', () => ({
  loadGltf: vi.fn(() =>
    Promise.resolve(fakeGltf(['idle', 'wailFollow', 'run', 'meow', 'eat', 'rub'])),
  ),
  unloadGltf: vi.fn(() => Promise.resolve()),
}));
const residents = vi.hoisted(() => ({ roots: [] as Group[] }));
vi.mock('@/render/sandbox/avatars', () => ({
  createResidentView: vi.fn(() => {
    const root = new Group();
    residents.roots.push(root);
    return Promise.resolve({
      root,
      setLocomotion() {},
      play() {},
      update() {},
      dispose() {},
    });
  }),
}));
const audio = vi.hoisted(() => ({ meow: vi.fn(), purr: vi.fn(), setListener: vi.fn() }));
vi.mock('@/audio/audio', () => audio);

describe('미니게임 조립(가짜 엔진)', () => {
  async function setup(seed = 5) {
    const engine = createFakeEngine();
    engine.setView(new Scene(), engine.camera);
    vi.spyOn(engine.canvas, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 844,
      bottom: 390,
      width: 844,
      height: 390,
      x: 0,
      y: 0,
      toJSON() {},
    });
    const game = createFlee366(seed);
    await game.load(engine);
    const input = createActionStream(document.body);
    game.start(input, 0);
    const tick = (ms: number) => {
      for (let t = 0; t < ms; t += 16) game.update(16);
    };
    const cleanup = () => {
      game.dispose();
      input.dispose();
      engine.dispose();
    };
    return { engine, game, input, tick, cleanup };
  }
  const press = (code: string) => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
  };

  it('카운트다운 3초 동안은 시간이 흐르지 않고, 끝나면 달리기 시작한다', async () => {
    const { game, tick, cleanup } = await setup();
    expect(useMinigameHud.getState().countdown).toBe(3);
    tick(2800);
    expect(game.state.elapsedMs).toBe(0);
    expect(game.state.distance).toBe(0);
    tick(400);
    expect(game.state.elapsedMs).toBeGreaterThan(0);
    expect(game.result().durationMs).toBeLessThan(1000);
    cleanup();
  });

  const pointer = (type: string, target: EventTarget, x: number, y: number, id = 1) =>
    target.dispatchEvent(
      new PointerEvent(type, {
        pointerId: id,
        pointerType: 'touch',
        isPrimary: id === 1,
        clientX: x,
        clientY: y,
        bubbles: true,
      }),
    );
  const tap = (canvas: HTMLElement, x: number) => {
    pointer('pointerdown', canvas, x, 200);
    pointer('pointerup', window, x, 200);
  };
  const swipe = (canvas: HTMLElement, dx: number, dy: number) => {
    pointer('pointerdown', canvas, 400, 200);
    pointer('pointermove', window, 400 + dx, 200 + dy);
    pointer('pointerup', window, 400 + dx, 200 + dy);
  };

  it('A/D·방향키와 화면 왼쪽·오른쪽 절반 탭으로 한 레인씩 옮긴다', async () => {
    const { engine, game, tick, cleanup } = await setup();
    tick(3300);
    press('KeyA');
    expect(game.state.lane).toBe(0);
    press('ArrowLeft');
    expect(game.state.lane).toBe(0);
    press('KeyD');
    press('ArrowRight');
    expect(game.state.lane).toBe(2);
    tap(engine.canvas, 100);
    expect(game.state.lane).toBe(1);
    tap(engine.canvas, 700);
    expect(game.state.lane).toBe(2);
    // 키를 누르고 있는 반복 입력은 무시
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA', repeat: true }));
    expect(game.state.lane).toBe(2);
    expect(engine.canvas.hasAttribute('data-ui')).toBe(true);
    cleanup();
    expect(engine.canvas.hasAttribute('data-ui')).toBe(false);
  });

  it('네 방향 스와이프로 레인 이동·점프·슬라이드를 한다', async () => {
    const { engine, game, tick, cleanup } = await setup();
    tick(3300);
    swipe(engine.canvas, -40, 5);
    expect(game.state.lane).toBe(0);
    swipe(engine.canvas, 40, 5);
    expect(game.state.lane).toBe(1);
    swipe(engine.canvas, 5, -40);
    expect(game.state.air).toBe('jump');
    // 뛰는 동안 주민이 떠오르고, 그 사이에도 레인을 옮긴다
    tick(300);
    expect(residents.roots.at(-1)?.position.y).toBeGreaterThan(1);
    swipe(engine.canvas, 40, 0);
    expect(game.state.lane).toBe(2);
    tick(350);
    expect(game.state.air).toBe('ground');
    swipe(engine.canvas, 0, 40);
    expect(game.state.air).toBe('slide');
    tick(300);
    // 비스듬히 틀었다가 다시 앞을 본다
    expect(Math.abs((residents.roots.at(-1)?.rotation.y ?? 0) - Math.PI)).toBeGreaterThan(0.5);
    tick(450);
    expect(residents.roots.at(-1)?.rotation.y).toBeCloseTo(Math.PI);
    expect(residents.roots.at(-1)?.position.y).toBe(0);
    cleanup();
  });

  it('W·↑는 점프, S·↓는 슬라이드', async () => {
    const { game, tick, cleanup } = await setup();
    tick(3300);
    for (const [code, air] of [
      ['KeyW', 'jump'],
      ['KeyS', 'slide'],
      ['ArrowUp', 'jump'],
      ['ArrowDown', 'slide'],
    ] as const) {
      press(code);
      expect(game.state.air, code).toBe(air);
      tick(720);
      expect(game.state.air, code).toBe('ground');
      // 막힌 줄에 걸려 끝나지 않게 한다
      Object.assign(game.state, { hits: 0, gap: 20 });
    }
    cleanup();
  });

  it('카운트다운 동안 누른 것은 듣지 않는다', async () => {
    const { engine, game, tick, cleanup } = await setup();
    tick(1000);
    press('KeyA');
    press('KeyW');
    tap(engine.canvas, 700);
    swipe(engine.canvas, 0, 40);
    tick(2200);
    expect(game.state.lane).toBe(1);
    expect(game.state.air).toBe('ground');
    cleanup();
  });

  it('E/Space 던지기: 북어가 없으면 아무 일 없고, 있으면 씅질이가 먹는다', async () => {
    const { engine, game, input, tick, cleanup } = await setup();
    tick(3300);
    input.trigger('act');
    expect(game.state.eatMs).toBe(0);
    expect(useMinigameHud.getState().caption).toBe('북어가 없어요');
    // 빈손일 때는 버튼이 없어 엄지 자리를 비워 둔다
    expect(useMinigameHud.getState().actionLabel).toBeNull();
    (game.state as { held: number }).held = 2;
    input.trigger('act');
    expect(useMinigameHud.getState().actionLabel).toBe('북어 던지기');
    expect(game.state.held).toBe(1);
    expect(game.state.eatMs).toBeGreaterThan(0);

    // 북어가 떨어지면 말풍선이 뜨고 씅질이는 그 자리에 멈춰 있다
    tick(450);
    const bubble = engine.scene.getObjectByName('EatBubble');
    const at = bubble?.position.z ?? 0;
    expect(bubble?.visible).toBe(true);
    tick(500);
    expect(bubble?.position.z).toBeCloseTo(at);
    Object.assign(game.state, { hits: 0, gap: 20 });
    tick(1200);
    expect(game.state.eatMs).toBe(0);
    expect(bubble?.visible).toBe(false);
    cleanup();
  });

  it('입력 없이 두면 붙잡혀 끝나고, 결과는 서버 검사를 통과한다', async () => {
    const { game, tick, cleanup } = await setup();
    let frames = 0;
    while (!game.finished && frames++ < 60 * 200) game.update(16);
    expect(game.finished).toBe(true);
    expect(game.state.over).not.toBeNull();
    const { score, durationMs } = game.result();
    expect(score).toBe(flee366Days(durationMs));
    expect(score).toBe(game.days);
    expect(isPlausibleScore('flee366', score, durationMs)).toBe(true);
    expect(useMinigameHud.getState().caption).toContain('이장님께 붙잡혔다');
    expect(audio.meow).toHaveBeenCalledWith('wail', expect.any(Object));
    tick(100);
    cleanup();
  });

  it('세 번째로 걸려 깜빡이던 중에 끝나도 붙잡힌 주민은 보인다', async () => {
    let checked = 0;
    for (let seed = 0; seed < 12 && checked === 0; seed++) {
      const { game, cleanup } = await setup(seed);
      let frames = 0;
      while (game.state.over === null && frames++ < 60 * 200) game.update(16);
      if (game.state.over === 'hits') {
        checked++;
        // 붙잡힌 장면이 흐르는 동안 한 프레임도 사라지지 않는다
        for (let t = 0; t < 700; t += 16) {
          game.update(16);
          expect(residents.roots.at(-1)?.visible).toBe(true);
        }
      }
      cleanup();
    }
    expect(checked).toBe(1);
  });

  it('dispose 뒤에는 키 입력이 규칙에 닿지 않고, 두 번 불러도 안전하다', async () => {
    const { engine, game, tick, cleanup } = await setup();
    tick(3300);
    cleanup();
    press('KeyA');
    press('KeyW');
    swipe(engine.canvas, -40, 0);
    tap(engine.canvas, 100);
    expect(game.state.lane).toBe(1);
    expect(game.state.air).toBe('ground');
    expect(() => game.dispose()).not.toThrow();
  });
});

describe('장애물 그리기', () => {
  it('어떤 코스에서도 보이는 구간의 장애물이 인스턴스 수를 넘지 않는다(안 보이는 장애물 없음)', () => {
    let most = 0;
    for (let seed = 0; seed < 200; seed++) {
      const course = createCourse(seed);
      course.ensure(1500);
      for (const from of course.rows) {
        const seen = course.rows.filter(
          (r) => r.d >= from.d && r.d <= from.d + VIEW_AHEAD + VIEW_BEHIND,
        );
        const counts = new Map<string, number>();
        for (const kind of seen.flatMap((r) => r.kinds))
          if (kind) counts.set(kind, (counts.get(kind) ?? 0) + 1);
        most = Math.max(most, ...counts.values());
      }
    }
    expect(most).toBeLessThanOrEqual(OBSTACLE_CAPACITY);
  });

  it.each(OBSTACLE_KINDS)('%s: 코스에 놓이면 그려진다', (kind) => {
    const course = createCourse(1, [
      { id: kind, minDays: 0, rows: [{ lanes: [null, kind, null] }] },
    ]);
    const layer = createObstacleLayer(course);
    const drawn = () =>
      layer.root.children.reduce((n, c) => n + (c instanceof InstancedMesh ? c.count : 0), 0);
    layer.update(0, 0);
    expect(drawn()).toBe(0);
    course.ensure(200);
    layer.update(0, 0);
    const pickups = course.pickups.filter((p) => p.d <= VIEW_AHEAD).length;
    expect(drawn() - pickups).toBe(course.rows.filter((r) => r.d <= VIEW_AHEAD).length);
    layer.dispose();
  });

  it('건너오는 자전거는 규칙과 같은 자리에 그려진다', () => {
    const bikes = PATTERNS.filter((p) => p.id === 'bikeCross');
    const course = createCourse(1, bikes);
    course.ensure(200);
    const layer = createObstacleLayer(course);
    const row = course.rows.find((r) => r.moving);
    const moving = row?.moving;
    if (!row || !moving) throw new Error('자전거 줄이 없습니다');
    const meshes = layer.root.children.filter((c) => c instanceof InstancedMesh);
    const at = new Matrix4();
    for (const distance of [0, (moving.startD + moving.endD) / 2, moving.endD]) {
      layer.update(distance, 0);
      const drawn = meshes.flatMap((m) =>
        Array.from({ length: m.count }, (_, i) => {
          m.getMatrixAt(i, at);
          return new Vector3().setFromMatrixPosition(at);
        }),
      );
      const x = obstacleX(row, moving.to, distance);
      expect(
        drawn.some((p) => Math.abs(p.z + row.d) < 1e-3 && Math.abs(p.x - x) < 1e-3),
        `${distance}m`,
      ).toBe(true);
    }
    layer.dispose();
  });
});
