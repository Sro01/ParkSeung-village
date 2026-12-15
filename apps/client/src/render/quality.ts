import type { Engine } from './engine';

export type QualityTier = 'low' | 'mid' | 'high';

const PIXEL_RATIO_CAP: Record<QualityTier, number> = { high: 2, mid: 1.5, low: 1 };
const LOWER: Record<QualityTier, QualityTier | null> = { high: 'mid', mid: 'low', low: null };

const MIN_FPS = 28;
const WINDOW_MS = 5000;

export function lowerTier(tier: QualityTier): QualityTier | null {
  return LOWER[tier];
}

export function pixelRatioFor(tier: QualityTier, devicePixelRatio: number): number {
  return Math.min(devicePixelRatio, PIXEL_RATIO_CAP[tier]);
}

export interface FpsGovernor {
  /** 바꾸면 쌓인 기록을 비우고 새 단계에서 다시 본다. */
  tier: QualityTier;
  /** 프레임 간격을 넣는다. 단계를 내려야 하면 새 단계를, 아니면 null. */
  sample(dtMs: number): QualityTier | null;
  reset(): void;
}

/** 최근 5초의 평균 fps가 28 미만이면 한 단계 내린다(5초가 다 차기 전에는 판정하지 않는다). */
export function createFpsGovernor(initial: QualityTier): FpsGovernor {
  let tier = initial;
  let frames: number[] = [];
  let head = 0;
  let sumMs = 0;

  const reset = () => {
    frames = [];
    head = 0;
    sumMs = 0;
  };

  return {
    get tier() {
      return tier;
    },
    set tier(next) {
      if (next === tier) return;
      tier = next;
      reset();
    },
    reset,
    sample(dtMs) {
      frames.push(dtMs);
      sumMs += dtMs;
      // 창을 넘친 오래된 프레임을 빼되 창이 5초 아래로 줄지는 않게 한다
      while (head < frames.length && sumMs - (frames[head] ?? 0) >= WINDOW_MS - 1e-6) {
        sumMs -= frames[head] ?? 0;
        head += 1;
      }
      if (head > 1024) {
        frames = frames.slice(head);
        head = 0;
      }
      if (sumMs < WINDOW_MS - 1e-6) return null;
      const fps = ((frames.length - head) * 1000) / sumMs;
      if (fps >= MIN_FPS) return null;
      const next = lowerTier(tier);
      reset();
      if (!next) return null;
      tier = next;
      return next;
    },
  };
}

/** 엔진 프레임을 지켜보다 느리면 품질을 한 단계씩 내린다. 반환값은 해제 함수. */
export function autoQuality(engine: Engine): () => void {
  const governor = createFpsGovernor(engine.quality);
  return engine.onFrame((dtMs) => {
    // 바깥에서 setQuality로 바꾼 단계를 따라간다
    governor.tier = engine.quality;
    const next = governor.sample(dtMs);
    if (next) engine.setQuality(next);
  });
}
