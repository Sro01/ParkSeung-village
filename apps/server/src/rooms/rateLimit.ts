export interface RateRule {
  /** 한꺼번에 쓸 수 있는 최대 횟수 */
  burst: number;
  /** 초당 다시 차는 횟수 */
  perSec: number;
}

// 부동소수 누적 오차로 정확히 1이 안 되는 경우를 받아 준다.
const EPSILON = 1e-9;

/** 토큰 버킷. 시각은 호출하는 쪽이 넘긴다(테스트에서 시계를 마음대로 돌릴 수 있게). */
export class TokenBucket {
  readonly #rule: RateRule;
  #tokens: number;
  #at: number;

  constructor(rule: RateRule, nowMs: number) {
    this.#rule = rule;
    this.#tokens = rule.burst;
    this.#at = nowMs;
  }

  take(nowMs: number): boolean {
    if (nowMs > this.#at) {
      const refill = ((nowMs - this.#at) / 1000) * this.#rule.perSec;
      this.#tokens = Math.min(this.#rule.burst, this.#tokens + refill);
      this.#at = nowMs;
    }
    if (this.#tokens < 1 - EPSILON) return false;
    this.#tokens -= 1;
    return true;
  }
}
