import { describe, expect, it } from 'vitest';
import type { Engine } from './engine';
import { recordFrames, summarize, type FrameReport } from './frameRecorder';

const gaps = (...parts: [ms: number, count: number][]) =>
  Float32Array.from(parts.flatMap(([ms, count]) => Array<number>(count).fill(ms)));
const script = new Float32Array([4, 5, 6]);

describe('프레임 기록 요약', () => {
  it('고른 60fps는 늦은 프레임이 없다. 1ms로 잘린 시각도 늦은 것으로 세지 않는다', () => {
    const r = summarize(gaps([16, 1000], [17, 2000]), script);
    expect(r.fps).toBeCloseTo(60, 0);
    expect(r).toMatchObject({ late60: 0, late30: 0, locked30: false, script: 5 });
  });

  it('끊긴 프레임의 비율과 느린 1%를 안다', () => {
    const r = summarize(gaps([16.7, 940], [33.3, 40], [50, 20]), script);
    expect(r.late60).toBeCloseTo(0.06);
    expect(r.late30).toBeCloseTo(0.02);
    expect(r.slow1).toBeCloseTo(50);
    expect(r.longest).toBe(50);
    expect(r.longestAt).toBeCloseTo(17, 0);
  });

  it('시간이 갈수록 느려지는 것을 앞뒤 1/3로 안다', () => {
    const r = summarize(gaps([1000 / 60, 1200], [1000 / 40, 800], [1000 / 30, 600]), script);
    expect(r.first).toBeCloseTo(60, 0);
    expect(r.last).toBeCloseTo(30, 0);
  });

  it('저전력 모드처럼 30fps에 묶인 것과 그냥 느린 것을 가른다', () => {
    expect(summarize(gaps([33.3, 900]), script).locked30).toBe(true);
    expect(summarize(gaps([33.3, 400], [25, 300], [45, 300]), script).locked30).toBe(false);
  });
});

it('준비 시간과 멈춘 시간은 빼고 정한 만큼 잰 뒤 화질이 바뀐 때를 알린다', () => {
  let frame: ((dtMs: number) => void) | null = null;
  let now = 0;
  let ratio = 1.5;
  const canvas = { width: 1266, height: 585 };
  const engine = {
    quality: 'mid',
    scriptMs: 5,
    renderer: {
      domElement: canvas,
      getPixelRatio: () => ratio,
      getContext: () => ({ getExtension: () => null, RENDERER: 1, getParameter: () => '시험 GPU' }),
    },
    onFrame: (cb: (dtMs: number) => void) => {
      frame = cb;
      return () => (frame = null);
    },
  } as unknown as Engine;
  const clock = performance.now;
  performance.now = () => now;
  try {
    const reports: FrameReport[] = [];
    const seconds: number[] = [];
    recordFrames(
      engine,
      4,
      (s) => seconds.push(s),
      (r) => reports.push(r),
    );
    const run = (ms: number, step = 20) => {
      for (let t = 0; t < ms; t += step) {
        now += step;
        frame?.(step);
      }
    };
    frame!(0);
    run(3000);
    run(2000);
    now += 30_000; // 다른 앱에 다녀왔다
    frame!(0);
    ratio = 1.25;
    run(2100);
    expect(frame).toBeNull();
    expect(seconds).toEqual([1, 2, 3, 4]);
    expect(reports).toHaveLength(1);
    const [report] = reports;
    expect(report).toMatchObject({ gpu: '시험 GPU', script: 5 });
    expect(report?.fps).toBeCloseTo(50, 3);
    expect(report?.quality.map((q) => [Math.round(q.at), q.ratio])).toEqual([
      [0, 1.5],
      [2, 1.25],
    ]);
  } finally {
    performance.now = clock;
  }
});
