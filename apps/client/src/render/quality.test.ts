import { describe, expect, it, vi } from 'vitest';
import type { Engine } from './engine';
import {
  autoQuality,
  CAPTURE_MAX_SIDE,
  captureRatioFor,
  controlQuality,
  DEFAULT_RATIO,
  createQualityGovernor,
  isSoftwareRenderer,
  LAST_FULL_STEP,
  pixelRatioFor,
  QUALITY_STEPS,
} from './quality';

const LAST = QUALITY_STEPS.length - 1;

/** fpsAt(칸)의 속도로 seconds초를 흘려보내고 거쳐 간 칸들을 돌려준다 */
function play(
  gov: ReturnType<typeof createQualityGovernor>,
  seconds: number,
  fpsAt: (step: number) => number,
): number[] {
  const visited: number[] = [];
  for (let t = 0; t < seconds * 1000;) {
    const dt = 1000 / fpsAt(gov.step);
    t += dt;
    const next = gov.sample(dt);
    if (next !== null) visited.push(next);
  }
  return visited;
}

describe('createQualityGovernor', () => {
  it('60fps가 나오면 내리지 않는다', () => {
    const gov = createQualityGovernor(0);
    expect(play(gov, 60, () => 60)).toEqual([]);
  });

  it('50fps가 이어지면 5초 안에 한 칸 내린다', () => {
    const gov = createQualityGovernor(3);
    expect(play(gov, 5, () => 50)[0]).toBe(4);
  });

  it('57fps는 봐준다', () => {
    const gov = createQualityGovernor(3);
    expect(play(gov, 30, () => 57)).toEqual([]);
  });

  it('1초쯤 느려졌다 돌아오거나 한 번씩 길게 끊겨도 내리지 않는다', () => {
    const gov = createQualityGovernor(0);
    play(gov, 5, () => 60);
    play(gov, 1, () => 25);
    play(gov, 5, () => 60);
    for (let i = 0; i < 10; i++) {
      gov.sample(100);
      play(gov, 1, () => 60);
    }
    expect(gov.step).toBe(0);
  });

  it('길게 끊기는 일이 잦으면 진짜 느린 것으로 센다', () => {
    const gov = createQualityGovernor(0);
    expect(play(gov, 6, () => 12).length).toBeGreaterThan(0);
  });

  it('탭에서 돌아온 직후(dt 0)에는 새로 잰다', () => {
    const gov = createQualityGovernor(3);
    play(gov, 3, () => 40);
    gov.sample(0);
    expect(play(gov, 2.5, () => 40)).toEqual([]);
  });

  it('여유가 있으면 한 칸씩 올라가고, 느렸던 칸으로는 다시 가지 않는다', () => {
    const gov = createQualityGovernor(3);
    // 1번 칸부터는 이 기기에 벅차다
    const visited = play(gov, 120, (s) => (s <= 1 ? 45 : 60));
    expect(visited).toEqual([2, 1, 2]);
  });

  it('60에서 30으로 뚝 떨어지는 기기도 60이 나오는 칸까지 내려간다', () => {
    const gov = createQualityGovernor(3);
    play(gov, 40, (s) => (s >= 5 ? 60 : 30));
    expect(gov.step).toBe(5);
    expect(gov.target).toBe(60);
  });

  it('화면이 30Hz로 묶였으면 칸을 되돌리고 30을 목표로 삼는다', () => {
    const gov = createQualityGovernor(3);
    play(gov, 60, () => 30);
    expect(gov.step).toBe(3);
    expect(gov.target).toBeCloseTo(30, 0);
    // 저전력 모드가 풀리면 다시 60을 지킨다
    play(gov, 5, () => 60);
    expect(gov.target).toBe(60);
  });

  it('120Hz 화면에서 70fps로 도는 것은 느린 것이 아니다', () => {
    const gov = createQualityGovernor(0);
    expect(play(gov, 20, () => 70)).toEqual([]);
  });

  it('아주 느리면 여러 칸씩 bare 끝까지 내려간다', () => {
    const gov = createQualityGovernor(3);
    expect(play(gov, 60, (s) => 8 + s * 1.5)).toEqual([7, LAST]);
  });

  it('조금 느린 기기는 bare로 가지 않는다', () => {
    const gov = createQualityGovernor(0);
    play(gov, 60, (s) => 26 + s * 3);
    expect(gov.step).toBe(LAST_FULL_STEP);
    expect(gov.target).toBe(60);
  });
});

describe('픽셀 비율', () => {
  it('상한을 주지 않으면 단계의 기본값(high 2, mid 1.5, low 1)을 쓴다', () => {
    expect(pixelRatioFor('high', 3)).toBe(2);
    expect(pixelRatioFor('mid', 3)).toBe(1.5);
    expect(pixelRatioFor('low', 3)).toBe(1);
    expect(pixelRatioFor('low', 0.8)).toBe(0.8);
    expect(pixelRatioFor('mid', 3, 1.25)).toBe(1.25);
  });

  it('내려갈수록 싸진다', () => {
    const cost = { high: 2, mid: 1, low: 0, bare: -1 };
    QUALITY_STEPS.slice(1).forEach((s, i) => {
      const prev = QUALITY_STEPS[i]!;
      expect(s.ratio).toBeLessThanOrEqual(prev.ratio);
      expect(cost[s.tier]).toBeLessThanOrEqual(cost[prev.tier]);
    });
  });
});

/** 정해 둔 GPU 이름과 프레임 간격으로 도는 가짜 엔진. 엔진처럼 dtMs를 100에서 자른다 */
function fakeEngine(gpu: string) {
  let now = 0;
  let frame = (_dtMs: number) => {};
  let listeners = 0;
  const tiers: string[] = [];
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const gl = { getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1 }), getParameter: () => gpu };
  const engine = {
    stalled: false,
    renderer: { getContext: () => gl },
    setQuality: (tier: string) => tiers.push(tier),
    onFrame: (cb: (dtMs: number) => void) => {
      frame = cb;
      listeners += 1;
      return () => {
        listeners -= 1;
        frame = () => {};
      };
    },
  } as unknown as Engine;
  return {
    engine,
    tiers,
    listeners: () => listeners,
    /** 사진 찍기가 낀 프레임: 실제 간격은 gap이고 엔진은 직전 dtMs를 준다 */
    stall(gap: number, dtMs: number) {
      (engine as { stalled: boolean }).stalled = true;
      now += gap;
      frame(dtMs);
      (engine as { stalled: boolean }).stalled = false;
    },
    run(ms: number, interval: number) {
      frame(0);
      for (let t = 0; t < ms; t += interval) {
        now += interval;
        frame(Math.min(interval, 100));
      }
    },
  };
}

describe('autoQuality', () => {
  it('GPU 없이 그리는 기기는 처음부터 가장 싼 단계로 연다', () => {
    const { engine, tiers } = fakeEngine('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))');
    autoQuality(engine);
    expect(tiers).toEqual(['bare']);
    expect(isSoftwareRenderer('Apple GPU')).toBe(false);
    expect(isSoftwareRenderer('Adreno (TM) 610')).toBe(false);
    vi.restoreAllMocks();
  });

  it('한 프레임에 0.4초 걸리는 기기도 실제 시간으로 4초 안에 가장 싼 단계로 내린다', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { engine, tiers, run } = fakeEngine('Mali-G31');
    autoQuality(engine);
    run(4000, 400);
    expect(tiers.at(-1)).toBe('bare');
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
});

describe('captureRatioFor', () => {
  it('화면 화질과 상관없이 2~3배고, 긴 변은 3840과 GPU 한계를 넘지 않는다', () => {
    const phone = (dpr: number) => captureRatioFor(dpr, 844, 390, 16384);
    expect([1, 2, 2.625, 3, 4].map(phone)).toEqual([2, 2, 2.625, 3, 3]);
    expect(captureRatioFor(2, 2560, 1440, 16384) * 2560).toBe(CAPTURE_MAX_SIDE);
    expect(captureRatioFor(2, 1440, 2560, 16384) * 2560).toBe(CAPTURE_MAX_SIDE);
    expect(captureRatioFor(3, 844, 390, 2048) * 844).toBeCloseTo(2048);
  });
});

describe('controlQuality', () => {
  it('사진을 연달아 찍어 벌어진 간격은 느린 것으로 치지 않는다', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { engine, tiers, run, stall } = fakeEngine('Mali-G31');
    autoQuality(engine);
    run(1000, 16);
    for (let i = 0; i < 100; i++) {
      stall(600, 16);
      run(48, 16);
    }
    expect(tiers).toEqual(['mid']);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('고정하면 아무리 느려도 그대로고, 자동으로 돌아오면 처음 칸부터 새로 잰다', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { engine, tiers, listeners, run } = fakeEngine('Mali-G31');
    const control = controlQuality(engine, 'auto');
    expect(control.fixed).toBe(false);
    run(4000, 400);
    expect(tiers.at(-1)).toBe('bare');

    control.choose('high');
    expect(control.fixed).toBe(true);
    expect(listeners()).toBe(0);
    run(20000, 400);
    expect(tiers.at(-1)).toBe('high');

    control.choose('auto');
    expect(control.fixed).toBe(false);
    expect(tiers.at(-1)).toBe('mid');
    run(4000, 400);
    expect(tiers.at(-1)).toBe('bare');
    control.dispose();
    expect(listeners()).toBe(0);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('고정 화질은 자동이 오르내리는 칸 가운데 하나씩이다', () => {
    const at = (['low', 'mid', 'high'] as const).map((tier) =>
      QUALITY_STEPS.findIndex((s) => s.tier === tier && s.ratio === DEFAULT_RATIO[tier]),
    );
    expect(at).toEqual([LAST_FULL_STEP, 3, 0]);
  });
});
