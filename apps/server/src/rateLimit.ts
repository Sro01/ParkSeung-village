export interface RateRule {
  /** 한꺼번에 쓸 수 있는 최대 횟수 */
  burst: number;
  /** 초당 다시 차는 횟수 */
  perSec: number;
}

// 부동소수 누적 오차로 정확히 1이 안 되는 경우를 받아 준다.
const EPSILON = 1e-9;
const SWEEP_INTERVAL_MS = 60_000;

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
    if (!this.has(nowMs)) return false;
    this.#tokens -= 1;
    return true;
  }

  /** 토큰을 쓰지 않고 하나 이상 남았는지 */
  has(nowMs: number): boolean {
    this.refill(nowMs);
    return this.#tokens >= 1 - EPSILON;
  }

  full(nowMs: number): boolean {
    this.refill(nowMs);
    return this.#tokens >= this.#rule.burst - EPSILON;
  }

  private refill(nowMs: number): void {
    if (nowMs <= this.#at) return;
    const refill = ((nowMs - this.#at) / 1000) * this.#rule.perSec;
    this.#tokens = Math.min(this.#rule.burst, this.#tokens + refill);
    this.#at = nowMs;
  }
}

/** 메시지 종류마다 버킷 하나 */
export function createLimits<K extends string>(
  rates: Readonly<Record<K, RateRule>>,
  nowMs: number,
): Record<K, TokenBucket> {
  const entries = Object.entries<RateRule>(rates).map(([type, rule]) => [
    type,
    new TokenBucket(rule, nowMs),
  ]);
  return Object.fromEntries(entries) as Record<K, TokenBucket>;
}

/** 방에서 한 연결이 이 이상 보내면 Colyseus가 연결을 끊는다(메시지별 제한보다 한참 위) */
export const MAX_MESSAGES_PER_SEC = 60;

/** 키(주소·playerId)마다 규칙 여러 개(예: 1분·1시간)를 함께 거는 토큰 버킷. 모두 남아야 통과한다. */
export class KeyedLimiter {
  readonly #rules: readonly RateRule[];
  readonly #buckets = new Map<string, TokenBucket[]>();
  #sweptAt = 0;

  constructor(rules: readonly RateRule[]) {
    this.#rules = rules;
  }

  /** 모든 규칙에 토큰이 있으면 하나씩 쓰고 true. 막혔으면 아무것도 쓰지 않는다 */
  take(key: string, nowMs: number): boolean {
    const buckets = this.bucketsOf(key, nowMs);
    if (!buckets.every((b) => b.has(nowMs))) return false;
    for (const b of buckets) b.take(nowMs);
    return true;
  }

  blocked(key: string, nowMs: number): boolean {
    const buckets = this.#buckets.get(key);
    return buckets !== undefined && !buckets.every((b) => b.has(nowMs));
  }

  get size(): number {
    return this.#buckets.size;
  }

  private bucketsOf(key: string, nowMs: number): TokenBucket[] {
    this.sweep(nowMs);
    let buckets = this.#buckets.get(key);
    if (!buckets) {
      buckets = this.#rules.map((rule) => new TokenBucket(rule, nowMs));
      this.#buckets.set(key, buckets);
    }
    return buckets;
  }

  // 다시 가득 찬 키는 새로 만든 것과 같으므로 지워 메모리가 쌓이지 않게 한다.
  private sweep(nowMs: number): void {
    if (nowMs - this.#sweptAt < SWEEP_INTERVAL_MS) return;
    this.#sweptAt = nowMs;
    for (const [key, buckets] of this.#buckets) {
      if (buckets.every((b) => b.full(nowMs))) this.#buckets.delete(key);
    }
  }
}

/** 없는 마을 코드·틀린 이전 코드 대입: 주소마다 1분 10번, 1시간 60번(REST와 방 입장이 함께 센다) */
export const CODE_GUESS_RULES: readonly RateRule[] = [
  { burst: 10, perSec: 10 / 60 },
  { burst: 60, perSec: 60 / 3600 },
];

/**
 * 방 입장(Colyseus onAuth)은 소켓 주소를 모른다. index.ts가 매치메이킹 요청마다 이 헤더에
 * 소켓 주소를 덮어써 넘긴다(클라이언트가 보낸 같은 이름의 헤더는 지워진다).
 */
export const PEER_ADDRESS_HEADER = 'x-psv-peer-address';

/**
 * 요청한 클라이언트 주소. trustProxy(Railway처럼 X-Real-IP를 직접 덮어쓰는 프록시 뒤)일 때만 헤더를 믿는다.
 * X-Forwarded-For의 첫 값은 클라이언트가 지어 보낼 수 있어 쓰지 않는다.
 */
export function clientAddress(
  header: (name: string) => string | null | undefined,
  peer: string | undefined,
  trustProxy: boolean,
): string | undefined {
  const real = trustProxy ? header('x-real-ip')?.trim() : undefined;
  return real || peer || undefined;
}
