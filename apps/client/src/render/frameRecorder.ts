import { MAX_FRAME_MS, type Engine } from './engine';
import type { QualityTier } from './quality';

/** 이보다 긴 틈은 느린 프레임이 아니라 쉬어 간 것(다른 앱, 로딩)으로 보고 뺀다 */
const PAUSE_MS = 1000;
/** 처음 화면이 뜬 직후에는 셰이더 컴파일과 텍스처 올리기가 몰려 있어 조금 지나서 잰다 */
const WARMUP_MS = 3000;
// 브라우저가 프레임 시각을 1ms 단위로 자르거나 조금씩 흔들므로 한 번 제때 못 그린 것이 분명할 때만 센다
const LATE_60_MS = 20;
const LATE_30_MS = 36;

export interface QualityMark {
  /** 재기 시작한 뒤 지난 시간(초) */
  at: number;
  tier: QualityTier;
  ratio: number;
  /** 실제로 그리는 크기 */
  width: number;
  height: number;
}

export interface FrameSummary {
  fps: number;
  /** 가장 느린 1% 프레임이 시작되는 시간(ms) */
  slow1: number;
  /** 60fps·30fps에 맞춰 못 그린 프레임의 비율(0~1) */
  late60: number;
  late30: number;
  /** 앞 1/3과 뒤 1/3의 평균 fps */
  first: number;
  last: number;
  /** 한 프레임에 스크립트가 쓴 시간의 가운데 값과 느린 5%(ms) */
  script: number;
  script95: number;
  /** 가장 길게 멈춘 프레임(ms)과 그때(초) */
  longest: number;
  longestAt: number;
  /** 거의 모든 프레임이 30fps에 묶여 있다(저전력 모드) */
  locked30: boolean;
}

export interface FrameReport extends FrameSummary {
  seconds: number;
  quality: readonly QualityMark[];
  gpu: string;
}

const fpsOf = (gaps: ArrayLike<number>, from: number, to: number): number => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += gaps[i] ?? 0;
  return sum > 0 ? ((to - from) * 1000) / sum : 0;
};
const share = (gaps: Float32Array, test: (ms: number) => boolean): number => {
  let n = 0;
  for (const ms of gaps) if (test(ms)) n += 1;
  return gaps.length ? n / gaps.length : 0;
};
const percentile = (values: Float32Array, p: number): number =>
  values.slice().sort()[Math.min(values.length - 1, Math.floor(values.length * p))] ?? 0;

/** gaps = 프레임 사이의 시간, script = 프레임마다 스크립트가 쓴 시간(ms) */
export function summarize(gaps: Float32Array, script: Float32Array): FrameSummary {
  // 앞·뒤는 프레임 수가 아니라 시간으로 나눈다. 느려진 구간은 프레임이 적다
  const total = gaps.reduce((a, b) => a + b, 0);
  let early = 0;
  let late = 0;
  let sum = 0;
  let longest = 0;
  let longestAt = 0;
  gaps.forEach((ms, i) => {
    if (ms > longest) {
      longest = ms;
      longestAt = sum / 1000;
    }
    if (sum < total / 3) early = i + 1;
    if (sum < (total * 2) / 3) late = i + 1;
    sum += ms;
  });
  return {
    fps: fpsOf(gaps, 0, gaps.length),
    slow1: percentile(gaps, 0.99),
    late60: share(gaps, (ms) => ms > LATE_60_MS),
    late30: share(gaps, (ms) => ms > LATE_30_MS),
    first: fpsOf(gaps, 0, early),
    last: fpsOf(gaps, late, gaps.length),
    script: percentile(script, 0.5),
    script95: percentile(script, 0.95),
    longest,
    longestAt,
    locked30: share(gaps, (ms) => ms > 30 && ms <= LATE_30_MS) > 0.8,
  };
}

function gpuName(engine: Engine): string {
  const gl = engine.renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
}

/**
 * 3D가 도는 seconds초 동안 프레임을 기록해 한 번 알린다. 3D가 멈춘 화면(로비)은 시간에 넣지 않는다.
 * onProgress는 1초마다 불린다. 반환값은 그만두는 함수
 */
export function recordFrames(
  engine: Engine,
  seconds: number,
  onProgress: (second: number, fps: number) => void,
  onDone: (report: FrameReport) => void,
): () => void {
  // 240Hz 화면까지 담는다
  const gaps = new Float32Array(seconds * 240);
  const script = new Float32Array(seconds * 240);
  const quality: QualityMark[] = [];
  let n = 0;
  let warmup = WARMUP_MS;
  let elapsed = 0;
  let second = 0;
  let secondFrom = 0;
  let last = 0;

  const noteQuality = () => {
    const tier = engine.quality;
    const ratio = engine.renderer.getPixelRatio();
    const prev = quality.at(-1);
    if (prev?.tier === tier && prev.ratio === ratio) return;
    const { width, height } = engine.renderer.domElement;
    quality.push({ at: elapsed / 1000, tier, ratio, width, height });
  };

  const off = engine.onFrame((dtMs) => {
    const now = performance.now();
    // 화면이 바뀐 시각의 간격은 엔진이 100ms에서 자른다. 콜백이 불린 시각은 앞선 일에 밀려 흔들리므로 긴 틈에만 쓴다
    const gap = dtMs < MAX_FRAME_MS ? dtMs : now - last;
    last = now;
    if (dtMs === 0 || gap > PAUSE_MS) return;
    if (warmup > 0) {
      warmup -= gap;
      return;
    }
    noteQuality();
    gaps[n] = gap;
    script[n] = engine.scriptMs;
    n += 1;
    elapsed += gap;
    if (elapsed >= (second + 1) * 1000) {
      second = Math.floor(elapsed / 1000);
      onProgress(second, Math.round(fpsOf(gaps, secondFrom, n)));
      secondFrom = n;
    }
    if (elapsed < seconds * 1000 && n < gaps.length) return;
    off();
    onDone({
      ...summarize(gaps.subarray(0, n), script.subarray(0, n)),
      seconds: elapsed / 1000,
      quality,
      gpu: gpuName(engine),
    });
  });
  return off;
}
