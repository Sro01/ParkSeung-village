import type { Engine } from './engine';

/** bare = GPU가 아주 약하거나 없는 기기. 바닥 결·구름·점광원 대부분을 빼고 색과 맵 그림자만 남긴다 */
export type QualityTier = 'bare' | 'low' | 'mid' | 'high';

/** 품질 한 칸. tier는 그림자·빛 번짐의 양을, ratio는 픽셀 비율의 상한을 정한다 */
export interface QualityStep {
  tier: QualityTier;
  ratio: number;
}

/**
 * 비싼 것부터 낮은 칸으로. 폰이 시작하는 mid ×1.5에서는 그림자 거르기와 빛 번짐을 먼저 끄고(low),
 * 그래도 느리면 화면 전체가 흐려지는 픽셀 비율을 낮춘다
 */
export const QUALITY_STEPS: readonly QualityStep[] = [
  { tier: 'high', ratio: 2 },
  { tier: 'mid', ratio: 2 },
  { tier: 'mid', ratio: 1.75 },
  { tier: 'mid', ratio: 1.5 },
  { tier: 'low', ratio: 1.5 },
  { tier: 'low', ratio: 1.25 },
  { tier: 'low', ratio: 1 },
  { tier: 'bare', ratio: 1 },
  { tier: 'bare', ratio: 0.75 },
  { tier: 'bare', ratio: 0.6 },
];

/** 이 칸까지는 60fps를 못 지키면 내려간다. 그 아래는 화질을 크게 잃으므로 아주 느릴 때만 간다 */
export const LAST_FULL_STEP = QUALITY_STEPS.findIndex((s) => s.tier === 'bare') - 1;

/** 설정에서 고르는 화질. bare는 색과 그림자만 남아 고를 만한 화질이 아니므로 자동만 쓴다 */
export type QualityChoice = 'auto' | Exclude<QualityTier, 'bare'>;

const PHONE_START = 3;
const SOFTWARE_START = LAST_FULL_STEP + 1;
/**
 * 단계만 정했을 때의 픽셀 비율. 설정에서 고정한 화질도 이 값을 쓴다.
 * high = 가장 좋은 칸, mid = 폰이 시작하는 칸, low = 그림이 크게 달라지는 bare 바로 위의 가장 싼 칸
 */
export const DEFAULT_RATIO: Readonly<Record<QualityTier, number>> = {
  high: 2,
  mid: 1.5,
  low: 1,
  bare: 1,
};

export function pixelRatioFor(
  tier: QualityTier,
  devicePixelRatio: number,
  cap = DEFAULT_RATIO[tier],
): number {
  return Math.min(devicePixelRatio, cap);
}

/**
 * 사진의 긴 변 상한(4K UHD). 폰·태블릿은 3배로도 닿지 않고, 5K 모니터를 2배로 읽을 때의
 * 1470만 화소(색 버퍼만 59MB, PNG 압축 몇 초)를 830만 화소로 막는다
 */
export const CAPTURE_MAX_SIDE = 3840;

/** 사진을 읽을 픽셀 비율. 화면 화질과 상관없이 2~3배, 긴 변은 상한과 GPU 한계 안 */
export function captureRatioFor(
  devicePixelRatio: number,
  width: number,
  height: number,
  gpuMax: number,
): number {
  const sharp = Math.min(3, Math.max(2, devicePixelRatio));
  return Math.min(sharp, Math.min(CAPTURE_MAX_SIDE, gpuMax) / Math.max(width, height));
}

const TARGET_FPS = 60;
/** 목표의 이만큼 밑이 이어지면 내린다(60이면 55) */
const SLOW = 55 / 60;
/** 목표에 거의 닿았다고 보는 비율. 이만큼이 오래 이어져야 한 칸 올려 본다 */
const FULL = 58 / 60;
const WINDOW_MS = 1200;
/** 느린 창이 이만큼 이어져야 내린다(약 3.6초). 1초쯤 되는 끊김은 창 두 개에 걸칠 수 있다 */
const SLOW_WINDOWS = 3;
/** 이보다 긴 프레임은 로딩·탭 복귀 같은 한 번의 끊김으로 보고 뺀다. 잦으면 진짜 느린 것이라 센다 */
const HITCH_MS = 70;
const MAX_HITCH_SHARE = 0.15;
/** 한 번 길게 멈춘 것만으로 창 하나가 차지 않게 자르는 길이 */
const MAX_SAMPLE_MS = WINDOW_MS / 2;
/** 단계를 바꾼 뒤 캔버스와 셰이더가 자리 잡을 때까지 재지 않는다 */
const SETTLE_MS = 700;
/** 빠른 창이 이만큼 이어지면 한 칸 올려 본다(약 10초) */
const FULL_WINDOWS = 8;
/** 내린 뒤 이만큼은 빨라져야 그리는 양 탓이었다고 본다 */
const FASTER = 1.08;
/** 목표의 이만큼도 안 나오면(60이면 27) 아주 느린 것으로 보고 더 빨리, 두 칸씩(그 절반도 안 되면 네 칸씩) bare까지 내린다. 저전력 30Hz는 여기 들지 않는다 */
const CRAWL = 0.45;

export interface QualityGovernor {
  /** QUALITY_STEPS의 몇 번째 칸인지 */
  readonly step: number;
  /** 지금 목표로 삼은 fps. 화면이 30Hz로 묶인 기기에서는 내려간다 */
  readonly target: number;
  /** 프레임 간격을 넣는다. 칸을 바꿔야 하면 새 칸 번호, 아니면 null. 0은 멈췄다 다시 시작했다는 뜻이다 */
  sample(dtMs: number): number | null;
}

/**
 * 60fps를 지키는 칸을 찾는다.
 * - 약 3.6초 이어서 느리면 한 칸 내린다. 한 번의 끊김은 세지 않는다.
 * - 오래 여유가 있으면 한 칸 올려 보되, 느려서 내려온 칸으로는 다시 올라가지 않아 왔다 갔다 하지 않는다.
 * - 가장 싼 칸까지 내려도 그대로면 그리는 양 탓이 아니라 화면이 묶인 것(저전력 30Hz)이라 보고, 칸을 되돌리고 그 속도를 목표로 삼는다.
 *   화면 주사율에 맞춰 60에서 30으로 뚝 떨어지는 기기가 있어, 중간 칸에서 그대로라고 바로 묶였다고 보지는 않는다.
 */
export function createQualityGovernor(
  start: number,
  steps: number = QUALITY_STEPS.length,
): QualityGovernor {
  let step = start;
  let target = TARGET_FPS;
  /** 이보다 비싼 칸은 느렸다 */
  let ceiling = 0;
  let settle = SETTLE_MS;
  let sum = 0;
  let frames = 0;
  let hitches = 0;
  let hitchMs = 0;
  let slow = 0;
  let full = 0;
  /** 내려 보는 중이면 처음 칸과 그때의 fps */
  let trialFrom = -1;
  let trialFps = 0;

  const clearWindow = () => {
    sum = frames = hitches = hitchMs = 0;
  };
  const go = (next: number) => {
    step = next;
    settle = SETTLE_MS;
    slow = full = 0;
    clearWindow();
    return next;
  };

  const judge = (fps: number): number | null => {
    if (trialFrom >= 0 && fps >= trialFps * FASTER) trialFrom = -1;
    // 저전력 모드가 풀렸다
    if (target < TARGET_FPS && fps > target * 1.3) target = TARGET_FPS;
    if (fps >= target * SLOW) {
      slow = 0;
      full = fps >= target * FULL ? full + 1 : 0;
      if (full < FULL_WINDOWS || step <= ceiling) return null;
      return go(step - 1);
    }
    full = 0;
    slow += 1;
    const crawling = fps < target * CRAWL;
    if (slow < (crawling ? SLOW_WINDOWS - 1 : SLOW_WINDOWS)) return null;
    const floor = crawling ? steps - 1 : Math.max(step, Math.min(LAST_FULL_STEP, steps - 1));
    if (trialFrom >= 0 && step === floor) {
      const back = trialFrom;
      trialFrom = -1;
      target = fps;
      ceiling = back;
      return go(back);
    }
    if (step >= floor) {
      slow = 0;
      return null;
    }
    if (trialFrom < 0) {
      trialFrom = step;
      trialFps = fps;
    }
    ceiling = Math.max(ceiling, step + 1);
    const down = !crawling ? 1 : fps < (target * CRAWL) / 2 ? 4 : 2;
    return go(Math.min(floor, step + down));
  };

  return {
    get step() {
      return step;
    },
    get target() {
      return target;
    },
    sample(dtMs) {
      if (dtMs <= 0) {
        settle = SETTLE_MS;
        slow = full = 0;
        clearWindow();
        return null;
      }
      if (settle > 0) {
        settle -= dtMs;
        return null;
      }
      if (dtMs > HITCH_MS) {
        hitches += 1;
        hitchMs += dtMs;
      }
      sum += dtMs;
      frames += 1;
      if (sum < WINDOW_MS) return null;
      // 끊김이 드물면 그 프레임들을 뺀 나머지로 재고, 잦으면 전부 센다
      const rare = hitches / frames <= MAX_HITCH_SHARE;
      const fps = rare ? ((frames - hitches) * 1000) / (sum - hitchMs) : (frames * 1000) / sum;
      clearWindow();
      return judge(fps);
    },
  };
}

/** GPU 없이 CPU로 그리는 브라우저인가(하드웨어 가속이 꺼졌거나 드라이버가 막혔을 때) */
export function isSoftwareRenderer(name: string): boolean {
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
}

function rendererName(gl: WebGLRenderingContext | WebGL2RenderingContext): string {
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
}

/**
 * 손가락으로 쓰는 기기(폰)는 가운데 칸에서 시작해 여유가 있으면 올라간다.
 * GPU가 없으면 비싼 셰이더를 컴파일하는 데만 몇 초씩 멈추므로 처음부터 가장 싼 것으로 연다
 */
function startStep(engine: Engine): number {
  if (isSoftwareRenderer(rendererName(engine.renderer.getContext()))) return SOFTWARE_START;
  return window.matchMedia?.('(pointer: coarse)').matches ? PHONE_START : 0;
}

/** 개발 중 주소의 ?quality=bare|low|mid|high로 고정한 단계 */
function fixedTier(): QualityTier | null {
  if (!import.meta.env.DEV) return null;
  const q = new URLSearchParams(window.location.search).get('quality');
  return q === 'bare' || q === 'low' || q === 'mid' || q === 'high' ? q : null;
}

export interface QualityControl {
  /** 한 화질에 고정되어 느려져도 바뀌지 않는다 */
  readonly fixed: boolean;
  /** 자동을 고르면 처음 칸부터 새로 잰다 */
  choose(choice: QualityChoice): void;
  dispose(): void;
}

/** 고른 화질을 엔진에 건다. 개발 주소의 ?quality=가 있으면 그것이 이긴다 */
export function controlQuality(engine: Engine, first: QualityChoice): QualityControl {
  const dev = fixedTier();
  let stopAuto: (() => void) | null = null;
  const choose = (choice: QualityChoice) => {
    stopAuto?.();
    stopAuto = null;
    const tier = dev ?? (choice === 'auto' ? null : choice);
    if (tier) engine.setQuality(tier);
    else stopAuto = autoQuality(engine);
  };
  choose(first);
  return {
    get fixed() {
      return stopAuto === null;
    },
    choose,
    dispose: () => stopAuto?.(),
  };
}

/** 엔진 프레임을 지켜보며 60fps를 지키는 품질 칸을 찾는다. 반환값은 해제 함수. */
export function autoQuality(engine: Engine): () => void {
  const apply = (i: number) => {
    const s = QUALITY_STEPS[i];
    if (s) engine.setQuality(s.tier, s.ratio);
  };
  const governor = createQualityGovernor(startStep(engine));
  apply(governor.step);
  // 엔진이 주는 dtMs는 100ms에서 잘려, 아주 느린 기기일수록 내리기까지 몇 배로 오래 걸린다
  let last = performance.now();
  return engine.onFrame((dtMs) => {
    const now = performance.now();
    // 사진을 찍느라 벌어진 간격은 화질 탓이 아니다
    const gap = engine.stalled ? dtMs : now - last;
    const next = governor.sample(dtMs > 0 ? Math.min(gap, MAX_SAMPLE_MS) : 0);
    last = now;
    if (next !== null) apply(next);
  });
}
